import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "@arise/client";
import { defineCommand, runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { registerLocalApproval, runOutput } from "./output.js";
import {
  daemonControlCommands,
  doctorExtraCommands,
  extrasCommands,
  registryExtraCommands,
  routeExtraCommands,
} from "./surface-extras-command.js";

let dir = "";
let status = 200;
let response: unknown = { ok: true, id: "full-accepted-id", reloadProblems: ["fixture warning"] };
const calls: { url: string; method: string; body: unknown }[] = [];
const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:19873" });
const client = new AriseApi({
  baseUrl: connection.baseUrl,
  fetchImpl: createConnectionFetch(
    connection,
    async () => "fixture-token",
    async (url, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-token");
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      return Response.json(response, { status });
    },
  ),
});
const command = defineCommand({
  subCommands: {
    ...extrasCommands(client),
    registry: defineCommand({ subCommands: registryExtraCommands(client) }),
    route: defineCommand({ subCommands: routeExtraCommands(client) }),
    daemon: defineCommand({ subCommands: daemonControlCommands(client) }),
    doctor: defineCommand({ subCommands: doctorExtraCommands(client) }),
  },
});
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "arise-surface-extras-"));
});
beforeEach(() => {
  status = 200;
  response = { ok: true, id: "full-accepted-id", reloadProblems: ["fixture warning"] };
  calls.length = 0;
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

async function file(value: unknown): Promise<string> {
  const path = join(dir, `${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(value));
  return path;
}

const registryKinds = ["agents", "skills", "tools", "mcps", "pipelines", "channels", "triggers", "cron"];
for (const kind of registryKinds) {
  test(`registry ${kind} test preserves complete JSON and repo after awaited approval`, async () => {
    const body = { input: { nested: [1, null, true] }, args: ["a", "b"], headers: { "X-Fixture": "yes" }, arbitrary: 2 };
    const path = await file(body);
    const rawArgs = ["registry", "test", kind, "pack/name:entry%2F", "--repo", "/exact/repo", "--input", path];
    await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(calls).toHaveLength(0);
    registerLocalApproval(async (approval) => {
      await Promise.resolve();
      expect(calls).toHaveLength(0);
      expect(approval.operation).toBe(`registry_${kind}_test`);
      expect(approval.target).toEqual({ param: { id: "pack/name:entry%2F" }, query: { repo: "/exact/repo" }, json: body });
      return true;
    });
    await runCommand(command, { rawArgs });
    expect(calls).toEqual([
      {
        url: `${connection.baseUrl}/api/${kind}/pack%2Fname%3Aentry%252F/test?repo=%2Fexact%2Frepo`,
        method: "POST",
        body,
      },
    ]);
    expect(log.mock.calls.at(-1)?.[0]).toContain("fixture warning");
  });
}

test("registry empty input defaults to object; webhook registry test validates only", async () => {
  registerLocalApproval(async () => true);
  await runCommand(command, { rawArgs: ["registry", "test", "agents", "exact"] });
  await runCommand(command, { rawArgs: ["registry", "test", "webhooks", "pack/hook", "--repo", "/repo"] });
  expect(calls[0]?.body).toEqual({});
  expect(calls[1]).toEqual({
    url: `${connection.baseUrl}/api/webhooks/pack%2Fhook/validate?repo=%2Frepo`,
    method: "POST",
    body: null,
  });
  const path = await file({ payload: { event: true } });
  await expect(runCommand(command, { rawArgs: ["registry", "test", "webhooks", "hook", "--input", path] })).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  expect(calls).toHaveLength(2);
});

test("route lists preserve repository without probing or approval", async () => {
  await runCommand(command, { rawArgs: ["route", "list", "--repo", "/exact/repo"] });
  await runCommand(command, { rawArgs: ["route", "list"] });
  expect(calls.map((call) => call.url)).toEqual([
    `${connection.baseUrl}/api/routes?repo=%2Fexact%2Frepo`,
    `${connection.baseUrl}/api/routes`,
  ]);
});

test("JSON route previews and doctor aliases work unattended", async () => {
  const path = await file({ text: "preview" });
  for (const rawArgs of [
    ["route", "test-input", "--input", path],
    ["doctor", "get"],
    ["doctor", "get", "--cached"],
    ["doctor", "scan"],
  ]) {
    await runOutput(true, () => runCommand(command, { rawArgs }));
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ data: { ok: true } });
    expect(process.exitCode).not.toBe(1);
  }
  expect(calls).toHaveLength(4);
});

test("route test-input retains all ingress fields and exits nonzero on rejection", async () => {
  const body = {
    text: "full request",
    source: "fixture",
    repo: "/repo",
    pipeline: "pack/pipeline",
    channel: "chat",
    actor: "operator",
    labels: { severity: "high" },
    mode: "autonomous",
    facts: { nested: [1, false] },
    body: ["unmodified", null],
    headers: { "X-Fixture": "yes" },
    query: { q: "?" },
    key: "exact-request-key",
  };
  const path = await file(body);
  const rawArgs = ["route", "test-input", "--input", path];
  response = { ok: false, rejected: "fixture", suggestions: ["other"], problems: ["details"] };
  await runCommand(command, { rawArgs });
  expect(calls[0]?.body).toEqual(body);
  expect(calls[0]?.url).toBe(`${connection.baseUrl}/api/routes/test`);
  expect(process.exitCode).toBe(1);
  expect(log.mock.calls.at(-1)?.[0]).toContain('"problems":["details"]');
});

test("explicit pipeline run sends complete repo prompt facts with exact encoded ID", async () => {
  const body = { repo: "/repo", prompt: "execute full prompt", facts: { nested: [1, { data: true }] } };
  const path = await file(body);
  const rawArgs = ["pipeline", "run", "pack/name:pipeline", "--input", path];
  await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  registerLocalApproval(async (approval) => {
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
    expect(approval.operation).toBe("pipeline_run");
    expect(approval.target).toEqual({ param: { id: "pack/name:pipeline" }, json: body });
    return true;
  });
  await runCommand(command, { rawArgs });
  expect(calls.at(-1)).toEqual({
    url: `${connection.baseUrl}/api/pipelines/pack%2Fname%3Apipeline/run`,
    method: "POST",
    body,
  });
  expect(log.mock.calls.at(-1)?.[0]).toContain("full-accepted-id");
});

for (const [rawArgs, operation, path, method] of [
  [["daemon", "restart"], "daemon_restart", "/restart", "POST"],
  [["doctor", "scan"], "doctor_scan", "/health/doctor/scan", "POST"],
  [["doctor", "get"], "doctor_get", "/health/doctor", "GET"],
  [["doctor", "get", "--cached"], "doctor_get", "/health/doctor?cached=1", "GET"],
] as const) {
  test(`${operation} ${rawArgs.join(" ")} preserves routine or restart approval policy`, async () => {
    if (operation === "daemon_restart") {
      await expect(runCommand(command, { rawArgs: [...rawArgs] })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
      expect(calls).toHaveLength(0);
    }
    registerLocalApproval(async (approval) => {
      await Promise.resolve();
      expect(calls).toHaveLength(0);
      expect(approval.operation).toBe(operation);
      return true;
    });
    await runCommand(command, { rawArgs: [...rawArgs] });
    expect(calls[0]).toEqual({ url: `${connection.baseUrl}/api${path}`, method, body: null });
  });
}

test("JSON mode never prompts or trusts an approval flag", async () => {
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  await runOutput(true, () => runCommand(command, { rawArgs: ["daemon", "restart"] }));
  expect(approvals).toBe(0);
  expect(calls).toHaveLength(0);
  expect(process.exitCode).toBe(1);
  const output: unknown = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
  expect(output).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED", needsConfirm: true } });
  for (const flag of ["--yes", "--confirm", "--approve"])
    await expect(runCommand(command, { rawArgs: ["daemon", "restart", flag] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

test("JSON reads preserve structured native result and HTTP failures without retries", async () => {
  await runOutput(true, () => runCommand(command, { rawArgs: ["route", "list"] }));
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: response });
  status = 422;
  response = { error: "routing rejected", suggestions: ["pipeline:fixture"], problems: ["fixture problem"] };
  await runOutput(true, () => runCommand(command, { rawArgs: ["route", "list"] }));
  expect(process.exitCode).toBe(1);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
    error: { httpStatus: 422, suggestions: ["pipeline:fixture"], problems: ["fixture problem"] },
  });
  expect(calls).toHaveLength(2);
});

test("non-routine execution and validation commands refuse ungranted JSON approval without prompting", async () => {
  const pipelineInput = await file({ repo: "/repo", prompt: "explicit run" });
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  for (const rawArgs of [
    ["pipeline", "run", "id", "--input", pipelineInput],
    ["registry", "test", "agents", "id"],
    ["registry", "test", "webhooks", "id"],
  ]) {
    await runOutput(true, () => runCommand(command, { rawArgs }));
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
  }
  expect(approvals).toBe(0);
  expect(calls.map((call) => call.url)).toEqual([`${connection.baseUrl}/api/config?scope=user`]);
});

test("repo-free route preview defaults source while explicit pipeline requires only repo and prompt", async () => {
  registerLocalApproval(async () => true);
  const routeInput = await file({ text: "repo-free" });
  await runCommand(command, { rawArgs: ["route", "test-input", "--input", routeInput] });
  expect(calls[0]?.body).toEqual({ text: "repo-free", source: "cli" });
  const pipelineInput = await file({ repo: "/repo", prompt: "minimal" });
  await runCommand(command, { rawArgs: ["pipeline", "run", "id", "--input", pipelineInput] });
  expect(calls.at(-1)?.body).toEqual({ repo: "/repo", prompt: "minimal" });
});

test("declined or content-changing trusted approval never sends HTTP", async () => {
  const rawArgs = ["registry", "test", "tools", "id"];
  registerLocalApproval(async () => false);
  await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  registerLocalApproval(async (approval) => {
    if (typeof approval.target === "object" && approval.target !== null && "json" in approval.target)
      approval.target.json = { changed: true };
    return true;
  });
  await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  expect(calls).toHaveLength(0);
});

test("invalid request, pipeline, and registry JSON fail before approval and HTTP", async () => {
  const invalid = [
    { prefix: ["route", "test-input"], body: { text: "x", facts: [] } },
    { prefix: ["route", "test-input"], body: { text: "x", headers: { x: 1 } } },
    { prefix: ["route", "test-input"], body: { text: "x", unknown: true } },
    { prefix: ["route", "test-input"], body: { mode: "interactive" } },
    { prefix: ["pipeline", "run", "id"], body: { prompt: "missing repo" } },
    { prefix: ["pipeline", "run", "id"], body: { repo: "x", prompt: "  " } },
    { prefix: ["pipeline", "run", "id"], body: { repo: "x", prompt: "x", facts: [] } },
    { prefix: ["pipeline", "run", "id"], body: { repo: "x", prompt: "x", extra: true } },
    { prefix: ["registry", "test", "agents", "id"], body: [] },
  ];
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  for (const item of invalid) {
    const path = await file(item.body);
    await expect(runCommand(command, { rawArgs: [...item.prefix, "--input", path] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  expect(approvals).toBe(0);
  expect(calls).toHaveLength(0);
});

test("unsupported scopes, ambiguous selectors, empty IDs and invalid files never dispatch", async () => {
  const path = await file({});
  const inputs = [
    ["registry", "test", "unknown", "id"],
    ["registry", "test", "agents", ""],
    ["registry", "test", "agents", "id", "--scope", "user"],
    ["route", "list", "--repo", ""],
    ["route", "test-input", "--repo", "wrong", "--input", path],
    ["pipeline", "run", "id", "--input", join(dir, "missing.json")],
  ];
  for (const rawArgs of inputs) await expect(runCommand(command, { rawArgs })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  const malformed = join(dir, "malformed.json");
  await writeFile(malformed, "{");
  await expect(runCommand(command, { rawArgs: ["registry", "test", "agents", "id", "--input", malformed] })).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  expect(calls).toHaveLength(0);
});

test("redirected stdin carries full JSON through route test without a real network or home", async () => {
  const apiUrl = new URL("./api.ts", import.meta.url).href;
  const extrasUrl = new URL("./surface-extras-command.ts", import.meta.url).href;
  const outputUrl = new URL("./output.ts", import.meta.url).href;
  const source = `
    import { defineCommand, runCommand } from ${JSON.stringify(import.meta.resolve("citty"))};
    import { AriseApi } from ${JSON.stringify(apiUrl)};
    import { routeExtraCommands } from ${JSON.stringify(extrasUrl)};
    import { registerLocalApproval } from ${JSON.stringify(outputUrl)};
    registerLocalApproval(async () => true);
    const client = new AriseApi({ baseUrl: "http://127.0.0.1:19873", fetchImpl: async (url, init) => Response.json({ ok: true, received: JSON.parse(init.body) }) });
    await runCommand(defineCommand({ subCommands: routeExtraCommands(client) }), { rawArgs: ["test-input", "--input", "-"] });
  `;
  const body = { text: "stdin request", source: "fixture", facts: { unicode: "日" }, body: [null] };
  const child = Bun.spawn([process.execPath, "-e", source], {
    cwd: dir,
    env: { PATH: "/usr/bin:/bin", HOME: dir, ARISE_HOME: join(dir, "home"), ARISE_TUNNEL: "none" },
    stdin: new Blob([JSON.stringify(body)]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect(stderr).toBe("");
  expect(exit).toBe(0);
  expect(JSON.parse(stdout)).toEqual({ ok: true, received: body });
});
