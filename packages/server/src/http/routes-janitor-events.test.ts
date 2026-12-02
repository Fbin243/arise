import { expect, test } from "bun:test";
import { janitorEventRoutes } from "./routes-janitor-events.js";
import { ProcessJanitor } from "../infra/process-janitor.js";

test("janitor events expose applied bounded reports and unsubscribe on cancellation", async () => {
  const janitor = new ProcessJanitor(
    "/unused",
    () => undefined,
    async (_, options) => ({
      ...options,
      actions: Array.from({ length: 1000 }, (_value, i) => ({ id: String(i), pid: i + 2, result: "live-owner" })),
    }),
  );
  const response = await janitorEventRoutes(janitor).request("/janitor/events");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("missing event stream");
  const decode = (data: Uint8Array | undefined) => new TextDecoder().decode(data);
  try {
    expect(decode((await reader.read()).value)).toContain("event: ready");
    await janitor.run(true);
    const applied = await janitor.run();
    const frame = decode((await reader.read()).value);
    expect(frame).toContain("event: janitor");
    const payload: unknown = JSON.parse(frame.split("data: ")[1] ?? "");
    expect(payload).toMatchObject({ dryRun: false, totalActions: 1000, truncated: true, actions: applied.actions });
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  expect((await janitor.run()).totalActions).toBe(1000);
  expect((await janitorEventRoutes(undefined).request("/janitor/events")).status).toBe(503);
});

test("slow event readers receive the newest waiting report without retaining intermediate sweeps", async () => {
  let calls = 0;
  const janitor = new ProcessJanitor(
    "/unused",
    () => undefined,
    async (_, options) => {
      calls++;
      return { ...options, actions: [{ id: String(calls), pid: 202, result: "removed" }] };
    },
  );
  const response = await janitorEventRoutes(janitor).request("/janitor/events");
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("missing event stream");
  try {
    await reader.read();
    await janitor.run();
    await Bun.sleep(0);
    for (let i = 0; i < 99; i++) await janitor.run();
    const frames: string[] = [];
    for (let i = 0; i < 3; i++) {
      const frame = new TextDecoder().decode((await reader.read()).value);
      frames.push(frame);
      if (frame.includes('"id":"100"')) break;
    }
    expect(frames[0]).toContain('"id":"1"');
    expect(frames.at(-1)).toContain('"id":"100"');
    expect(frames.length).toBeLessThanOrEqual(3);
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
});
