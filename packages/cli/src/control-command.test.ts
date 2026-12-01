import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "@arise/client";
import { defineCommand, runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { questControlCommands } from "./control-command.js";
import { registerLocalApproval, runOutput } from "./output.js";

let dir = "";
let status = 200;
let grants: string[] = [];
const calls: { path: string; method: string; body: unknown }[] = [];
const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:12345" });
const client = new AriseApi({
  baseUrl: connection.baseUrl,
  fetchImpl: createConnectionFetch(
    connection,
    async () => "fixture-only",
    async (url, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-only");
      calls.push({ path: String(url), method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      if (new URL(String(url)).pathname === "/api/config") {
        return Response.json({ scope: "user", repo: null, value: { cli: { unattendedOperations: grants } } });
      }
      return Response.json(status === 200 ? { forms: [], ok: true } : { error: "runtime unavailable", problems: ["fixture problem"] }, {
        status,
      });
    },
  ),
});
const command = defineCommand({ subCommands: questControlCommands(client) });
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "arise-control-"));
});
beforeEach(() => {
  calls.length = 0;
  status = 200;
  grants = [];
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

test("forms use exact encoded quest/session/form and preserve full nested answer", async () => {
  await runCommand(command, { rawArgs: ["forms", "list", "quest/full", "--session", "session/full"] });
  expect(calls[0]?.path).toContain("/quests/quest%2Ffull/sessions/session%2Ffull/forms");
  const path = await request({ answer: { selections: ["one", "two"], private: { value: "fixture" } } });
  const rawArgs = ["forms", "reply", "quest/full", "--session", "session/full", "--form", "form/full", "--input", path];
  await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  registerLocalApproval(async (approval) => {
    expect(approval.operation).toBe("quest_form_reply");
    expect(approval.target).toMatchObject({ param: { id: "quest/full", session: "session/full", form: "form/full" } });
    expect(calls).toHaveLength(1);
    await Promise.resolve();
    return true;
  });
  await runCommand(command, { rawArgs });
  expect(calls[1]).toMatchObject({ method: "POST", body: { answer: { selections: ["one", "two"], private: { value: "fixture" } } } });
  expect(calls[1]?.path).toContain("/forms/form%2Ffull/reply");
});

for (const body of [
  { kind: "decide", choice: "go", note: "", quest: "full-id" },
  { kind: "message", text: "exact text", quest: "full-id" },
  { kind: "resume" },
  { kind: "stop", reason: "emergency" },
]) {
  test(`validated ${body.kind} uses only the named signal endpoint`, async () => {
    const path = await request(body);
    const rawArgs = ["signal", "full-id", "--input", path];
    if (body.kind !== "stop") await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    registerLocalApproval(async () => {
      expect(body.kind).not.toBe("stop");
      return true;
    });
    await runCommand(command, { rawArgs });
    expect(calls.filter((call) => call.method === "GET")).toHaveLength(body.kind === "resume" ? 2 : 0);
    expect(calls.filter((call) => call.method === "POST")).toEqual([
      { path: `${connection.baseUrl}/api/quests/full-id/signal`, method: "POST", body },
    ]);
  });
}

for (const json of [false, true]) {
  for (const [body, operation, unrelated] of [
    [{ kind: "decide", choice: "approve", quest: "full-id", note: "exact approval" }, "quest_approve", "quest_unpause"],
    [{ kind: "resume", quest: "full-id" }, "quest_unpause", "quest_approve"],
  ] as const) {
    test(`${operation} signal enforces fresh scoped grants and revocation with json=${json}`, async () => {
      const path = await request(body);
      const execute = () => runCommand(command, { rawArgs: ["signal", "full-id", "--input", path] });
      if (json) {
        registerLocalApproval(async () => {
          throw new Error("must not prompt");
        });
      }
      for (const names of [[], [unrelated], [operation], []]) {
        grants = names;
        const start = calls.length;
        const allowed = names.includes(operation);
        if (json || allowed) await runOutput(json, execute);
        else await expect(execute()).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
        expect(calls.slice(start)).toEqual([
          { path: `${connection.baseUrl}/api/config?scope=user`, method: "GET", body: null },
          ...(allowed ? [{ path: `${connection.baseUrl}/api/quests/full-id/signal`, method: "POST", body }] : []),
        ]);
        const result = String(log.mock.calls.at(-1)?.[0]);
        if (json) expect(result.includes("CONFIRMATION_REQUIRED")).toBe(!allowed);
        if (allowed) expect(result).toContain('"ok":true');
      }
    });
  }
}

test("execution grants never authorize other signal choices or messages", async () => {
  grants = ["quest_approve", "quest_unpause"];
  for (const body of [
    { kind: "decide", choice: "reject" },
    { kind: "decide", choice: "other" },
    { kind: "decide", choice: "answer" },
    { kind: "message", text: "exact text" },
  ]) {
    const path = await request(body);
    await expect(runCommand(command, { rawArgs: ["signal", "full-id", "--input", path] })).rejects.toMatchObject({
      code: "CONFIRMATION_REQUIRED",
    });
  }
  expect(calls).toEqual([]);
});

for (const body of [
  { kind: "unknown" },
  { kind: "message", text: "" },
  { kind: "message", text: 4 },
  { kind: "resume", extra: true },
  { kind: "resume", quest: "different" },
  { kind: "decide", choice: "yes", note: false },
  { kind: "stop", reason: 2 },
  { kind: "resume", quest: "" },
  { kind: "decide" },
  [],
]) {
  test(`invalid signal is rejected before HTTP: ${JSON.stringify(body)}`, async () => {
    const path = await request(body);
    await expect(runCommand(command, { rawArgs: ["signal", "full-id", "--input", path] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(calls).toHaveLength(0);
  });
}

test("reply object validation, exact targets and approval bypasses fail closed", async () => {
  for (const body of [{}, { answer: [] }, { answer: {}, extra: true }]) {
    const path = await request(body);
    await expect(
      runCommand(command, { rawArgs: ["forms", "reply", "quest", "--session", "session", "--form", "form", "--input", path] }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  const path = await request({ kind: "resume" });
  for (const flags of [["--approve"], ["--confirm"], ["--yes"]]) {
    await expect(runCommand(command, { rawArgs: ["signal", "quest", "--input", path, ...flags] })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  }
  await expect(runCommand(command, { rawArgs: ["forms", "list", "quest", "--session", ""] })).rejects.toThrow();
  expect(calls).toHaveLength(0);
});

test("JSON blocks reply approval, preserves native runtime errors and allows emergency stop", async () => {
  const path = await request({ answer: { value: "private-fixture" } });
  registerLocalApproval(async () => {
    throw new Error("must not prompt");
  });
  await runOutput(true, () =>
    runCommand(command, { rawArgs: ["forms", "reply", "quest", "--session", "session", "--form", "form", "--input", path] }),
  );
  expect(log.mock.calls.at(-1)?.[0]).toContain("CONFIRMATION_REQUIRED");
  expect(log.mock.calls.at(-1)?.[0]).not.toContain("private-fixture");
  expect(calls).toHaveLength(0);
  status = 503;
  await expect(runCommand(command, { rawArgs: ["forms", "list", "quest", "--session", "session"] })).rejects.toMatchObject({
    status: 503,
    problems: ["fixture problem"],
  });
  status = 200;
  const stop = await request({ kind: "stop" });
  await runOutput(true, () => runCommand(command, { rawArgs: ["signal", "quest", "--input", stop] }));
  expect(log.mock.calls.at(-1)?.[0]).toContain('"data":');
});

test("malformed JSON and missing required exact identifiers never dispatch", async () => {
  const path = join(dir, "invalid.json");
  await writeFile(path, "{");
  await expect(runCommand(command, { rawArgs: ["signal", "quest", "--input", path] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(runCommand(command, { rawArgs: ["forms", "reply", "quest", "--session", "session", "--input", path] })).rejects.toThrow();
  await expect(runCommand(command, { rawArgs: ["signal", "", "--input", path] })).rejects.toThrow();
  expect(calls).toHaveLength(0);
});

test("redirected stdin preserves the full reply body without a real daemon", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "--eval",
      `
    import { AriseApi } from "./api.js";
    import { questControlCommands } from "./control-command.js";
    import { registerLocalApproval } from "./output.js";
    import { defineCommand, runCommand } from "citty";
    const client = new AriseApi({
      baseUrl: "http://127.0.0.1:12345",
      fetchImpl: async (url, init) => Response.json({ received: JSON.parse(init.body), url: String(url) })
    });
    registerLocalApproval(async () => true);
    await runCommand(defineCommand({ subCommands: questControlCommands(client) }), {
      rawArgs: ["forms", "reply", "full-quest", "--session", "full-session", "--form", "full-form", "--input", "-"]
    });
  `,
    ],
    { cwd: import.meta.dir, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  child.stdin.write(JSON.stringify({ answer: { nested: { choices: ["first", "second"] } } }));
  child.stdin.end();
  const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
  expect(JSON.parse(stdout)).toEqual({
    received: { answer: { nested: { choices: ["first", "second"] } } },
    url: `${connection.baseUrl}/api/quests/full-quest/sessions/full-session/forms/full-form/reply`,
  });
});
