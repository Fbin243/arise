import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { defineCommand, runCommand } from "citty";
import { AriseApi } from "./api.js";
import { registerLocalApproval, runOutput } from "./output.js";
import { watchSurfaceCommands } from "./watch-surface-command.js";

interface Observed {
  path: string;
  method: string;
  query: Record<string, string>;
  body: unknown;
}

const requests: Observed[] = [];
const watch = "11111111-1111-4111-8111-111111111111";
let status = 200;
const client = new AriseApi({
  baseUrl: "http://127.0.0.1:12345",
  fetchImpl: async (request, init) => {
    const url = new URL(request instanceof Request ? request.url : String(request));
    const observed = {
      path: url.pathname,
      method: init?.method ?? "GET",
      query: Object.fromEntries(url.searchParams),
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
    };
    requests.push(observed);
    if (status !== 200) return Response.json({ error: "watch failed", problems: ["fixture problem"] }, { status });
    return Response.json({ ...observed, reloadProblems: ["native warning"] });
  },
});
const command = defineCommand({ subCommands: watchSurfaceCommands(client) });
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeEach(() => {
  requests.length = 0;
  status = 200;
  registerLocalApproval();
  log = spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  registerLocalApproval();
  log.mockRestore();
  process.exitCode = 0;
});

test("watch list transmits every supported status and exact quest/watcher filters", async () => {
  for (const selectedStatus of ["active", "stopped", "expired", "failed"]) {
    await runCommand(command, { rawArgs: ["list", "--status", selectedStatus, "--quest", "quest-exact", "--watcher", "fixture.poll"] });
    expect(requests.at(-1)).toEqual({
      path: "/api/watches",
      method: "GET",
      query: { status: selectedStatus, quest: "quest-exact", watcher: "fixture.poll" },
      body: null,
    });
  }
  await runCommand(command, { rawArgs: ["list"] });
  expect(requests.at(-1)?.query).toEqual({});
});

test("watch get and bounded history use exact ids and HTTP-native limits", async () => {
  await runCommand(command, { rawArgs: ["get", watch] });
  await runCommand(command, { rawArgs: ["history", watch, "--limit", "7"] });
  await runCommand(command, { rawArgs: ["history", watch] });
  expect(requests).toMatchObject([
    { path: `/api/watches/${watch}`, method: "GET", query: {} },
    { path: `/api/watches/${watch}/runs`, method: "GET", query: { limit: "7" } },
    { path: `/api/watches/${watch}/runs`, method: "GET", query: { limit: "50" } },
  ]);
});

test("resume binds trusted approval to the full exact body before issuing one request", async () => {
  const approvals: unknown[] = [];
  registerLocalApproval(async (request) => {
    approvals.push(request);
    expect(requests.filter((item) => item.method === "POST").length).toBe(approvals.length - 1);
    return true;
  });
  await runCommand(command, { rawArgs: ["resume", watch, "--ttl", "1.5"] });
  await runCommand(command, { rawArgs: ["resume", watch] });
  expect(requests.filter((item) => item.method === "POST")).toMatchObject([
    { path: `/api/watches/${watch}/resume`, method: "POST", body: { ttlMin: 1.5 } },
    { path: `/api/watches/${watch}/resume`, method: "POST", body: {} },
  ]);
  expect(approvals).toMatchObject([
    { operation: "watch_resume", target: { param: { id: watch }, json: { ttlMin: 1.5 } } },
    { operation: "watch_resume", target: { param: { id: watch }, json: {} } },
  ]);
});

test("invalid ids, filters, limits and TTLs fail before HTTP", async () => {
  for (const id of ["../watch", "watch%2fother", "watch\\other", ".watch", watch.slice(0, 8)]) {
    await expect(runCommand(command, { rawArgs: ["get", id] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  }
  for (const limit of ["0", "-1", "501", "1.5", "Infinity", "NaN", ""]) {
    await expect(runCommand(command, { rawArgs: ["history", watch, "--limit", limit] })).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
  }
  for (const ttl of ["0", "-1", "Infinity", "NaN", ""]) {
    await expect(runCommand(command, { rawArgs: ["resume", watch, "--ttl", ttl] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  }
  await expect(runCommand(command, { rawArgs: ["list", "--status", "unknown"] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  await expect(runCommand(command, { rawArgs: ["list", "--watcher", "../fixture"] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  expect(requests).toHaveLength(0);
});

test("resume cannot bypass absent, denied or JSON approval", async () => {
  await expect(runCommand(command, { rawArgs: ["resume", watch] })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  registerLocalApproval(async () => false);
  await expect(runCommand(command, { rawArgs: ["resume", watch] })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  registerLocalApproval(async () => true);
  await runOutput(true, () => runCommand(command, { rawArgs: ["resume", watch] }));
  expect(log.mock.calls.at(-1)?.[0]).toContain("CONFIRMATION_REQUIRED");
  expect(requests).toHaveLength(3);
  expect(requests.every((item) => item.path === "/api/config" && item.method === "GET")).toBe(true);
});

test("JSON watch reads preserve native results while server errors propagate without retries", async () => {
  await runOutput(true, () => runCommand(command, { rawArgs: ["history", watch] }));
  expect(log.mock.calls).toHaveLength(1);
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({ data: { reloadProblems: ["native warning"] } });
  requests.length = 0;
  status = 503;
  await expect(runCommand(command, { rawArgs: ["get", watch] })).rejects.toMatchObject({ status: 503, problems: ["fixture problem"] });
  expect(requests).toHaveLength(1);
});
