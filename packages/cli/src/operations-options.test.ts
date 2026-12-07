import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { defineCommand, runCommand } from "citty";
import { AriseApi } from "./api.js";
import { operationsCommands } from "./operations-command.js";
import { runOutput } from "./output.js";

const calls: URL[] = [];
const methods: string[] = [];
let response = () => Response.json({ native: { values: [1, false] } });
const client = new AriseApi({
  baseUrl: "http://127.0.0.1:12345",
  fetchImpl: (input, init) => {
    calls.push(new URL(String(input)));
    methods.push(init?.method ?? "GET");
    return Promise.resolve(response());
  },
});
const command = defineCommand({ subCommands: operationsCommands(client) });
const log = spyOn(console, "log").mockImplementation(() => undefined);
afterAll(() => log.mockRestore());

afterEach(() => {
  calls.length = 0;
  methods.length = 0;
  log.mockClear();
  process.exitCode = 0;
  response = () => Response.json({ native: { values: [1, false] } });
});

test("metrics validates formats and preserves native JSON and Prometheus text envelopes", async () => {
  await runOutput(true, () => runCommand(command, { rawArgs: ["metrics"] }));
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: { native: { values: [1, false] } } });
  expect(calls[0]?.search).toBe("?format=json");
  response = () => new Response("# HELP fixture\nfixture 42\n", { headers: { "content-type": "text/plain" } });
  await runOutput(true, () => runCommand(command, { rawArgs: ["metrics", "--format", "prometheus"] }));
  expect(calls[1]?.search).toBe("?format=prometheus");
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: { text: "# HELP fixture\nfixture 42\n" } });
  await expect(runCommand(command, { rawArgs: ["metrics", "--format", "xml"] })).rejects.toThrow("--format");
  expect(calls).toHaveLength(2);
});

test("Prometheus errors remain structured failures instead of successful text", async () => {
  response = () => Response.json({ error: "fixture refused" }, { status: 403 });
  await runOutput(true, () => runCommand(command, { rawArgs: ["metrics", "--format", "prometheus"] }));
  expect(process.exitCode).toBe(1);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ error: { httpStatus: 403, message: "fixture refused" } });
});

test("bounded logs forwards exact supported level and tail and rejects invalid values before HTTP", async () => {
  await runCommand(command, { rawArgs: ["logs", "--tail", "7", "--level", "warn"] });
  expect(Object.fromEntries(calls[0]?.searchParams ?? [])).toEqual({ tail: "7", level: "warn" });
  for (const level of ["trace", "debug", "info", "error", "fatal", ""]) {
    await runCommand(command, { rawArgs: ["logs", "--level", level] });
    expect(calls.at(-1)?.searchParams.get("level")).toBe(level);
  }
  await runCommand(command, { rawArgs: ["logs"] });
  expect(Object.fromEntries(calls.at(-1)?.searchParams ?? [])).toEqual({ tail: "200" });
  const before = calls.length;
  for (const args of [
    ["--level", "warning"],
    ["--tail", "0"],
    ["--tail", "5001"],
    ["--tail", "1.5"],
    ["--tail", "Infinity"],
  ]) {
    await expect(runCommand(command, { rawArgs: ["logs", ...args] })).rejects.toThrow();
  }
  expect(calls).toHaveLength(before);
});

test("logs stream child never falls through to bounded logs", async () => {
  response = () => new Response("event: ready\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } });
  await runOutput(true, () => runCommand(command, { rawArgs: ["logs", "stream", "--follow", "--max-events", "1"] }));
  expect(calls.map((url) => url.pathname)).toEqual(["/api/logs/stream"]);
});

test("analytics forwards every actual server filter without inventing constraints", async () => {
  await runOutput(true, () =>
    runCommand(command, {
      rawArgs: ["analytics", "--from", "2026-01-01", "--to", "2026-12-31", "--groupBy", "model", "--repo", "/exact/a & b"],
    }),
  );
  expect(calls[0]?.pathname).toBe("/api/analytics");
  expect(Object.fromEntries(calls[0]?.searchParams ?? [])).toEqual({
    from: "2026-01-01",
    to: "2026-12-31",
    groupBy: "model",
    repo: "/exact/a & b",
  });
  await runCommand(command, { rawArgs: ["analytics"] });
  expect(calls[1]?.search).toBe("");
});

test("janitor commands use only explicit HTTP operations and preserve bounded reports", async () => {
  response = () => Response.json({ scope: "processes", dryRun: true, totalActions: 1000, truncated: true, actions: [] });
  for (const rawArgs of [["janitor"], ["janitor", "--dry-run"], ["janitor", "status"], ["janitor", "run"]]) {
    await runOutput(true, () => runCommand(command, { rawArgs }));
  }
  expect(calls.map((url) => url.pathname)).toEqual(["/api/janitor", "/api/janitor/dry-run", "/api/janitor", "/api/janitor/run"]);
  expect(methods).toEqual(["GET", "POST", "GET", "POST"]);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ data: { scope: "processes", totalActions: 1000 } });
  response = () => Response.json({ error: "ownership reconciliation already running" }, { status: 409 });
  await runOutput(true, () => runCommand(command, { rawArgs: ["janitor", "run"] }));
  expect(process.exitCode).toBe(1);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ error: { httpStatus: 409 } });
});
