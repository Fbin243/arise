import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { setup } from "../app/test-support.js";
import { FileLog, type FileLogOptions, type LogEntry, type PositionedLogEntry } from "../infra/logger.js";
import { opsRoutes } from "./routes-ops.js";

interface Snapshot {
  path: string;
  cursor: string;
  entries: PositionedLogEntry[];
}

function fixture(options?: FileLogOptions) {
  const { engine, dir } = setup();
  const log = new FileLog(join(dir, "daemon.log"), options);
  const app = opsRoutes({ engine, log });
  const snapshot = async (query = "") => {
    const response = await app.request(`/logs?replay=1${query}`);
    expect(response.status).toBe(200);
    const data = (await response.json()) as Snapshot;
    expect(data.cursor).toEqual(expect.any(String));
    return data;
  };
  return {
    app,
    log,
    snapshot,
    close: () => {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function events(response: Response) {
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("Missing event stream body");
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    async next() {
      while (!buffer.includes("\n\n")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("Event stream ended");
        buffer += decoder.decode(value, { stream: true });
      }
      const end = buffer.indexOf("\n\n");
      const lines = buffer.slice(0, end).split("\n");
      buffer = buffer.slice(end + 2);
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2);
      return { event: field("event"), id: field("id"), data: field("data") };
    },
    close: () => reader.cancel(),
  };
}

function logEvent(entry: PositionedLogEntry) {
  return { event: "log", id: entry.id, data: JSON.stringify(entry) };
}

function ready(id: string | undefined) {
  return { event: "ready", id, data: "{}" };
}

test("replay starts at a filtered snapshot boundary and hands off to live in file order", async () => {
  const { app, log, snapshot, close } = fixture();
  try {
    log.log("info", "below minimum");
    const filtered = await snapshot("&level=warn");
    expect(filtered.entries).toEqual([]);
    const duplicate = JSON.stringify({ level: "warn", ts: 123, msg: "identical ☃" });
    log.write(`${duplicate}\n${duplicate}\n`);
    log.log("info", "still below minimum");
    const persisted = await snapshot("&level=warn");
    const [first, second] = persisted.entries;
    if (first === undefined || second === undefined) throw new Error("Missing persisted entries");
    expect(first.id).not.toBe(second.id);

    const url = `/logs/stream?level=warn&cursor=${encodeURIComponent(filtered.cursor)}`;
    const stream = events(await app.request(url));
    try {
      log.log("info", "excluded during handoff");
      log.log("error", "during handoff");
      expect(await stream.next()).toEqual(logEvent(first));
      expect(await stream.next()).toEqual(logEvent(second));
      expect(await stream.next()).toEqual(ready(persisted.cursor));
      expect(await stream.next()).toMatchObject({ event: "log", data: expect.stringContaining("during handoff") });
      log.log("warn", "after handoff");
      const latest = (await snapshot("&level=warn")).entries.at(-1);
      if (latest === undefined) throw new Error("Missing live entry in history");
      expect(await stream.next()).toEqual(logEvent(latest));
    } finally {
      await stream.close();
    }

    const reconnected = events(await app.request(url, { headers: { "Last-Event-ID": first.id } }));
    try {
      expect(await reconnected.next()).toEqual(logEvent(second));
    } finally {
      await reconnected.close();
    }
  } finally {
    close();
  }
});

test("rotated files keep their positions and an expired cursor replays the newest retained history", async () => {
  const { app, log, snapshot, close } = fixture({ maxBytes: 1, keep: 3 });
  try {
    log.log("warn", "anchor");
    const anchor = await snapshot();
    for (const msg of ["one", "two", "three"]) log.log("warn", msg);
    const retained = await snapshot();
    expect(retained.entries[0]).toEqual(anchor.entries[0]);
    const url = `/logs/stream?cursor=${encodeURIComponent(anchor.cursor)}`;
    const replay = events(await app.request(url));
    try {
      for (const entry of retained.entries.slice(1)) expect(await replay.next()).toEqual(logEvent(entry));
      expect(await replay.next()).toEqual(ready(retained.cursor));
    } finally {
      await replay.close();
    }

    log.log("error", "four");
    const newest = await snapshot();
    expect(newest.entries.map((entry) => entry.msg)).toEqual(["one", "two", "three", "four"]);
    const expired = events(await app.request(url));
    try {
      for (const entry of newest.entries) expect(await expired.next()).toEqual(logEvent(entry));
      expect(await expired.next()).toEqual(ready(newest.cursor));
    } finally {
      await expired.close();
    }
  } finally {
    close();
  }
});

test("fractional replay history tails round up like legacy tails", async () => {
  const { app, log, snapshot, close } = fixture();
  try {
    log.write(Array.from({ length: 1024 }, (_, ts) => JSON.stringify({ ts, level: "warn", msg: `entry ${ts}` })).join("\n"));
    const legacy = await app.request("/logs?tail=1.5");
    expect(legacy.status).toBe(200);
    const { entries } = (await legacy.json()) as { entries: LogEntry[] };
    expect(entries.map((entry) => entry.ts)).toEqual([1022, 1023]);

    const replay = await snapshot("&tail=1.5");
    expect(replay.entries).toHaveLength(2);
    expect(replay.entries.map(({ id: _id, ...entry }) => entry)).toEqual(entries);
  } finally {
    close();
  }
});

test("empty snapshots replay at most 1000 newest records and legacy clients receive future logs only", async () => {
  const { app, log, snapshot, close } = fixture();
  try {
    const empty = await snapshot();
    expect(empty.entries).toEqual([]);
    log.write(Array.from({ length: 2000 }, (_, ts) => JSON.stringify({ ts, level: "warn", msg: `entry ${ts}` })).join("\n"));
    const history = await snapshot("&tail=5000");
    expect(history.entries.map((entry) => entry.ts)).toEqual(Array.from({ length: 1000 }, (_, index) => index + 1000));
    const replay = events(await app.request(`/logs/stream?cursor=${empty.cursor}`));
    try {
      for (const entry of history.entries) expect(await replay.next()).toEqual(logEvent(entry));
      expect(await replay.next()).toEqual(ready(history.cursor));
    } finally {
      await replay.close();
    }

    const legacyHistory = await app.request("/logs?tail=1");
    expect(await legacyHistory.json()).toEqual({
      path: log.path,
      entries: [{ ts: 1999, level: "warn", msg: "entry 1999", fields: {} }],
    });
    const legacy = events(await app.request("/logs/stream?level=warn", { headers: { "Last-Event-ID": empty.cursor } }));
    try {
      expect(await legacy.next()).toEqual(ready(undefined));
      log.log("info", "excluded");
      log.write(JSON.stringify({ ts: 2001, level: "warn", msg: "future only" }));
      expect(await legacy.next()).toEqual({
        event: "log",
        id: undefined,
        data: JSON.stringify({ ts: 2001, level: "warn", msg: "future only", fields: {} }),
      });
    } finally {
      await legacy.close();
    }
  } finally {
    close();
  }
});
