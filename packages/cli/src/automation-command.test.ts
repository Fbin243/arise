import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "@arise/client";
import { defineCommand, runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { controlCommands } from "./automation-command.js";
import { registerLocalApproval, runOutput } from "./output.js";

let dir = "";
let status = 200;
const calls: { path: string; method: string; body: unknown }[] = [];
const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:12345" });
const client = new AriseApi({
  baseUrl: connection.baseUrl,
  fetchImpl: createConnectionFetch(
    connection,
    async () => "fixture-token",
    async (url, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-token");
      calls.push({ path: String(url), method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      return Response.json(
        status === 200 ? { ok: true, reloadProblems: ["existing problem"] } : { error: "rejected", problems: ["fixture problem"] },
        { status },
      );
    },
  ),
});
const command = defineCommand({ subCommands: controlCommands(client) });
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "arise-automation-command-"));
});
beforeEach(() => {
  calls.length = 0;
  status = 200;
  registerLocalApproval();
  log = spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  log.mockRestore();
  registerLocalApproval();
  process.exitCode = 0;
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function request(value: unknown): Promise<string> {
  const path = join(dir, `${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(value));
  return path;
}

test("guardrail list and get preserve repo and namespaced exact IDs", async () => {
  await runCommand(command, { rawArgs: ["guardrail", "list", "--repo", "/exact/repo"] });
  await runCommand(command, { rawArgs: ["guardrail", "get", "pack/name:rule", "--repo", "/exact/repo"] });
  expect(calls[0]?.path).toBe(`${connection.baseUrl}/api/guardrails?repo=%2Fexact%2Frepo`);
  expect(calls[1]?.path).toContain("/guardrails/pack%2Fname%3Arule?repo=");
});

for (const operation of ["save", "enable", "disable", "delete", "test"]) {
  test(`guardrail ${operation} requires awaited exact approval and preserves its body/query`, async () => {
    const body =
      operation === "save"
        ? { raw: "on: [beforeStep]\nrun: fixture.sh\n" }
        : { point: "beforeStep", input: { nested: [1] }, labels: { mode: "strict" } };
    const path = await request(body);
    const flags = operation === "save" || operation === "test" ? ["--input", path] : [];
    const scope = operation === "test" ? [] : ["--scope", "project"];
    const rawArgs = ["guardrail", operation, "exact-id", "--repo", "/exact/repo", ...scope, ...flags];
    await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    registerLocalApproval(async (approval) => {
      expect(calls).toHaveLength(0);
      expect(approval.operation).toBe(`guardrail_${operation}`);
      expect(approval.target).toMatchObject({ param: { id: "exact-id" }, query: { repo: "/exact/repo" } });
      await Promise.resolve();
      return true;
    });
    await runCommand(command, { rawArgs });
    expect(calls).toHaveLength(1);
    const methods: Record<string, string> = { save: "PUT", enable: "PATCH", disable: "PATCH", delete: "DELETE", test: "POST" };
    expect(calls[0]?.method).toBe(methods[operation]);
    if (operation === "save" || operation === "test") expect(calls[0]?.body).toEqual(body);
    if (operation === "enable" || operation === "disable") expect(calls[0]?.body).toEqual({ enabled: operation === "enable" });
    if (operation !== "test") expect(calls[0]?.path).toContain("scope=project");
    expect(log.mock.calls.at(-1)?.[0]).toContain("existing problem");
  });
}

test("guardrail structured value save and empty test retain valid schema options", async () => {
  registerLocalApproval(async () => true);
  const path = await request({ value: { on: ["beforeStep"], run: "script.sh" } });
  await runCommand(command, { rawArgs: ["guardrail", "save", "exact", "--scope", "user", "--input", path] });
  expect(calls[0]?.body).toEqual({ value: { on: ["beforeStep"], run: "script.sh" } });
  const empty = await request({});
  await runCommand(command, { rawArgs: ["guardrail", "test", "exact", "--input", empty] });
  expect(calls[1]?.body).toEqual({});
});

for (const body of [{}, { raw: 1 }, { value: [] }, { raw: "x", value: {} }, { raw: "x", other: true }]) {
  test(`invalid guardrail save ${JSON.stringify(body)} never dispatches`, async () => {
    const path = await request(body);
    await expect(runCommand(command, { rawArgs: ["guardrail", "save", "id", "--scope", "user", "--input", path] })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(calls).toHaveLength(0);
  });
}

for (const body of [{ point: 1 }, { input: [] }, { labels: { a: 1 } }, { extra: true }]) {
  test(`invalid guardrail test ${JSON.stringify(body)} never dispatches`, async () => {
    const path = await request(body);
    await expect(runCommand(command, { rawArgs: ["guardrail", "test", "id", "--input", path] })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(calls).toHaveLength(0);
  });
}

test("mutation scopes, empty IDs and approval bypasses are refused", async () => {
  for (const flags of [
    [],
    ["--scope", "builtin"],
    ["--scope", "user", "--repo", "repo"],
    ["--scope", "project"],
    ["--scope", "project", "--repo", ""],
    ["--scope", "user", "--confirm"],
    ["--scope", "user", "--approve"],
    ["--scope", "user", "--yes"],
  ]) {
    await expect(runCommand(command, { rawArgs: ["guardrail", "delete", "id", ...flags] })).rejects.toThrow();
  }
  await expect(runCommand(command, { rawArgs: ["guardrail", "get", ""] })).rejects.toThrow();
  expect(calls).toHaveLength(0);
});

test("unsupported route selectors cannot silently target a different definition", async () => {
  const commands = [
    ["guardrail", "list", "--scope", "user"],
    ["guardrail", "get", "id", "--scope", "project"],
    ["guardrail", "test", "id", "--scope", "user"],
    ["webhook", "list", "--repo", "repo"],
    ["webhook", "deliveries", "id", "--repo", "repo"],
    ["webhook", "test", "id", "--repo", "repo"],
    ["webhook", "validate", "id", "--scope", "project"],
  ];
  for (const rawArgs of commands) {
    await expect(runCommand(command, { rawArgs })).rejects.toThrow();
  }
  expect(calls).toHaveLength(0);
});

test("webhook reads preserve bounded delivery limits and exact namespaced IDs", async () => {
  await runCommand(command, { rawArgs: ["webhook", "list"] });
  await runCommand(command, { rawArgs: ["webhook", "deliveries", "pack/name:hook", "--limit", "17"] });
  expect(calls[0]?.path).toBe(`${connection.baseUrl}/api/webhooks`);
  expect(calls[1]?.path).toContain("/webhooks/pack%2Fname%3Ahook/deliveries?limit=17");
  for (const limit of ["0", "201", "1.5", "NaN", ""]) {
    await expect(runCommand(command, { rawArgs: ["webhook", "deliveries", "hook", "--limit", limit] })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  }
  expect(calls).toHaveLength(2);
});

test("webhook validate selects repo and tests preserve arbitrary payload and header values", async () => {
  const body = { payload: [1, { nested: true }], headers: { "X-Fixture": ["one", "two"], count: 3 } };
  const path = await request(body);
  registerLocalApproval(async () => {
    throw new Error("Validation must not prompt");
  });
  await runCommand(command, { rawArgs: ["webhook", "validate", "hook", "--repo", "/exact/repo"] });
  registerLocalApproval();
  const rawArgs = ["webhook", "test", "hook", "--input", path];
  await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  expect(calls).toHaveLength(1);
  registerLocalApproval(async () => true);
  await runCommand(command, { rawArgs });
  expect(calls[0]?.path).toContain("/webhooks/hook/validate?repo=%2Fexact%2Frepo");
  expect(calls[1]?.body).toEqual(body);
  expect(calls.map((call) => call.method)).toEqual(["POST", "POST"]);
});

test("webhook test validates object input and accepts empty or null payload without coercion", async () => {
  for (const body of [{ headers: [] }, { extra: true }, []]) {
    const path = await request(body);
    await expect(runCommand(command, { rawArgs: ["webhook", "test", "hook", "--input", path] })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  }
  expect(calls).toHaveLength(0);
  registerLocalApproval(async () => true);
  for (const body of [{}, { payload: null }]) {
    const path = await request(body);
    await runCommand(command, { rawArgs: ["webhook", "test", "hook", "--input", path] });
    expect(calls.at(-1)?.body).toEqual(body);
  }
});

test("JSON webhook validation is routine but execution remains gated", async () => {
  registerLocalApproval(async () => {
    throw new Error("JSON must not prompt");
  });
  await runOutput(true, () => runCommand(command, { rawArgs: ["webhook", "validate", "hook", "--repo", "/exact/repo"] }));
  expect(process.exitCode ?? 0).toBe(0);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toContain("/webhooks/hook/validate?repo=%2Fexact%2Frepo");
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toHaveProperty("data");
});

test("all writes and tests refuse JSON approval without HTTP or prompting", async () => {
  const path = await request({});
  const save = await request({ raw: "fixture" });
  const commands = [
    ["guardrail", "save", "id", "--scope", "user", "--input", save],
    ["guardrail", "enable", "id", "--scope", "user"],
    ["guardrail", "disable", "id", "--scope", "user"],
    ["guardrail", "delete", "id", "--scope", "user"],
    ["guardrail", "test", "id", "--input", path],
    ["webhook", "test", "id", "--input", path],
  ];
  registerLocalApproval(async () => {
    throw new Error("must not prompt");
  });
  for (const rawArgs of commands) {
    await runOutput(true, () => runCommand(command, { rawArgs }));
    expect(log.mock.calls.at(-1)?.[0]).toContain("CONFIRMATION_REQUIRED");
  }
  expect(calls).toHaveLength(0);
});

test("native API errors survive and malformed input never becomes an empty body", async () => {
  status = 409;
  await expect(runCommand(command, { rawArgs: ["guardrail", "get", "exact"] })).rejects.toMatchObject({
    status: 409,
    problems: ["fixture problem"],
  });
  const path = join(dir, "bad.json");
  await writeFile(path, "{");
  await expect(runCommand(command, { rawArgs: ["webhook", "test", "hook", "--input", path] })).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  expect(calls).toHaveLength(1);
  status = 200;
  await runOutput(true, () => runCommand(command, { rawArgs: ["webhook", "list"] }));
  expect(log.mock.calls.at(-1)?.[0]).toContain('"data":');
});
