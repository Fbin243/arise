import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { operationsCommands } from "./operations-command.js";
import { runOutput } from "./output.js";
import { eventCommand, logStreamCommand } from "./stream-command.js";

let log: ReturnType<typeof spyOn<typeof console, "log">>;
let errorLog: ReturnType<typeof spyOn<typeof console, "error">>;

beforeEach(() => {
  log = spyOn(console, "log").mockImplementation(() => undefined);
  errorLog = spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  log.mockRestore();
  errorLog.mockRestore();
  process.exitCode = 0;
});

function client(text = 'event: changed\ndata: {"token":"private-fixture","text":"safe"}\n\n') {
  const calls: string[] = [];
  const api = new AriseApi({
    baseUrl: "http://127.0.0.1:7777",
    fetchImpl: async (input) => {
      calls.push(String(input));
      return new Response(text);
    },
  });
  return { api, calls };
}

test("JSON events emit NDJSON event and terminal summary without a result envelope", async () => {
  const { api, calls } = client();
  await runOutput(true, async () => {
    await runCommand(eventCommand(api), { rawArgs: ["--follow", "--max-events", "1", "--timeout", "2"] });
  });
  expect(calls).toEqual(["http://127.0.0.1:7777/api/events"]);
  expect(log.mock.calls).toHaveLength(2);
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
    type: "event",
    event: "changed",
    data: { token: "[REDACTED]", text: "safe" },
  });
  expect(JSON.parse(String(log.mock.calls[1]?.[0]))).toEqual({
    type: "summary",
    count: 1,
    truncated: true,
    timedOut: false,
  });
  expect(errorLog.mock.calls).toHaveLength(0);
});

test("direct command execution emits frames and logs stream uses fixed level route", async () => {
  const { api, calls } = client("data: plain\n\n");
  await runCommand(logStreamCommand(api), { rawArgs: ["--follow", "--level", "warn"] });
  expect(calls).toEqual(["http://127.0.0.1:7777/api/logs/stream?level=warn"]);
  expect(log.mock.calls).toHaveLength(2);
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({ type: "event", event: "message", data: "plain" });
});

test("logs --follow emits the same bounded NDJSON without also reading the log snapshot", async () => {
  const { api, calls } = client("data: first\n\ndata: second\n\n");
  await runOutput(true, async () => {
    await runCommand(operationsCommands(api).logs, {
      rawArgs: ["--follow", "--level", "fatal", "--timeout", "2", "--max-events", "1"],
    });
  });
  expect(calls).toEqual(["http://127.0.0.1:7777/api/logs/stream?level=fatal"]);
  expect(log.mock.calls.map((call) => JSON.parse(String(call[0])))).toEqual([
    { type: "event", event: "message", data: "first" },
    { type: "summary", count: 1, truncated: true, timedOut: false },
  ]);
  expect(errorLog.mock.calls).toEqual([]);
});

test("logs stream child dispatch does not fall through to a second observation", async () => {
  const { api, calls } = client("data: child\n\n");
  await runOutput(true, async () => {
    await runCommand(operationsCommands(api).logs, { rawArgs: ["stream", "--follow", "--max-events", "1"] });
  });
  expect(calls).toEqual(["http://127.0.0.1:7777/api/logs/stream"]);
  expect(log.mock.calls).toHaveLength(2);
  expect(errorLog.mock.calls).toEqual([]);
});

test("logs --follow rejects invalid observation options on stderr before HTTP", async () => {
  const { api, calls } = client();
  for (const args of [
    ["--timeout", "31"],
    ["--max-events", "0"],
    ["--level", "private-fixture"],
  ]) {
    await runOutput(true, () => runCommand(operationsCommands(api).logs, { rawArgs: ["--follow", ...args] }));
  }
  expect(calls).toEqual([]);
  expect(log.mock.calls).toEqual([]);
  expect(errorLog.mock.calls).toHaveLength(3);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("private-fixture");
  expect(process.exitCode).toBe(1);
});

test("missing follow and invalid limits fail inside stream output without stdout or HTTP", async () => {
  const { api, calls } = client();
  for (const rawArgs of [[], ["--follow", "--timeout", "31"], ["--follow", "--max-events", "0"]]) {
    await runOutput(true, async () => {
      await runCommand(eventCommand(api), { rawArgs });
    });
  }
  expect(log.mock.calls).toHaveLength(0);
  expect(errorLog.mock.calls).toHaveLength(3);
  expect(calls).toHaveLength(0);
  expect(process.exitCode).toBe(1);
});

test("invalid log level fails before HTTP and writes only stderr", async () => {
  const { api, calls } = client();
  await runOutput(true, async () => {
    await runCommand(logStreamCommand(api), { rawArgs: ["--follow", "--level", "private-fixture"] });
  });
  expect(calls).toHaveLength(0);
  expect(log.mock.calls).toHaveLength(0);
  expect(errorLog.mock.calls).toHaveLength(1);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("private-fixture");
});

test("HTTP errors remain on stderr with no success summary", async () => {
  const api = new AriseApi({
    baseUrl: "http://127.0.0.1:7777",
    fetchImpl: async () => new Response("private-fixture", { status: 403 }),
  });
  await runOutput(true, async () => {
    await runCommand(eventCommand(api), { rawArgs: ["--follow"] });
  });
  expect(log.mock.calls).toHaveLength(0);
  expect(errorLog.mock.calls).toHaveLength(1);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("private-fixture");
  expect(process.exitCode).toBe(1);
});

test("process cancellation ends a blocked observation and removes installed signal listeners", async () => {
  const beforeInt = process.listenerCount("SIGINT");
  const beforeTerm = process.listenerCount("SIGTERM");
  const api = new AriseApi({
    baseUrl: "http://127.0.0.1:7777",
    fetchImpl: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull() {
            process.emit("SIGINT");
          },
        }),
      ),
  });
  await runOutput(true, async () => {
    await runCommand(eventCommand(api), { rawArgs: ["--follow"] });
  });
  expect(log.mock.calls).toHaveLength(0);
  expect(errorLog.mock.calls).toHaveLength(1);
  expect(process.listenerCount("SIGINT")).toBe(beforeInt);
  expect(process.listenerCount("SIGTERM")).toBe(beforeTerm);
});
