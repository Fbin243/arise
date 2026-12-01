import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "@arise/client";
import { defineCommand, runCommand } from "citty";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { integrationSurfaceCommands, packSurfaceCommands } from "./extension-command.js";
import { registerLocalApproval, runOutput } from "./output.js";

interface Observed {
  method: string;
  path: string;
  scope: string | null;
  repo: string | null;
  body: unknown;
}

let dir = "";
const requests: Observed[] = [];
const connection = resolveDaemonConnection({ baseUrl: "http://127.0.0.1:12345" });
let status = 200;
const client = new AriseApi({
  baseUrl: connection.baseUrl,
  fetchImpl: createConnectionFetch(
    connection,
    async () => "fixture-token",
    async (request, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-token");
      const url = new URL(request instanceof Request ? request.url : String(request));
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      const observed = {
        method: init?.method ?? "GET",
        path: url.pathname,
        scope: url.searchParams.get("scope"),
        repo: url.searchParams.get("repo"),
        body,
      };
      requests.push(observed);
      if (status !== 200) return Response.json({ error: "review rejected", problems: ["content changed"] }, { status });
      return Response.json({ ...observed, reloadProblems: ["fixture warning"] });
    },
  ),
});
const pack = defineCommand({ subCommands: packSurfaceCommands(client) });
const integration = defineCommand({ subCommands: integrationSurfaceCommands(client) });
const user = ["--scope", "user"];
const project = ["--scope", "project", "--repo", "registered-fixture"];
let log: ReturnType<typeof spyOn<typeof console, "log">>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "arise-extension-command-"));
});
beforeEach(() => {
  requests.length = 0;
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

async function input(value: unknown): Promise<string> {
  const path = join(dir, `${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(value));
  return path;
}

test("pack get splits exact owner/name and scopes user/project views without leaking scope into unsupported query", async () => {
  await runCommand(pack, { rawArgs: ["get", "fixture/tool", ...user] });
  await runCommand(pack, { rawArgs: ["get", "fixture/tool", ...project] });
  expect(requests).toMatchObject([
    { method: "GET", path: "/api/packs/fixture/tool", scope: null, repo: null },
    { method: "GET", path: "/api/packs/fixture/tool", scope: null, repo: "registered-fixture" },
  ]);
  expect(log.mock.calls[0]?.[0]).toContain("fixture warning");
});

test("review phases run unattended and never automatically install", async () => {
  const approvals: unknown[] = [];
  registerLocalApproval(async (request) => {
    approvals.push(request);
    expect(requests.length).toBe(approvals.length - 1);
    return true;
  });
  await runCommand(pack, { rawArgs: ["inspect", "github:fixture/tool@v1", ...project] });
  await runCommand(pack, { rawArgs: ["update-review", "fixture/tool", ...user] });
  await runCommand(pack, { rawArgs: ["restore-review", ...project] });
  expect(requests).toMatchObject([
    {
      method: "POST",
      path: "/api/packs/inspect",
      body: { source: "github:fixture/tool@v1", scope: "project", repo: "registered-fixture" },
    },
    { method: "POST", path: "/api/packs/update", body: { id: "fixture/tool", scope: "user" } },
    { method: "POST", path: "/api/packs/restore", body: { scope: "project", repo: "registered-fixture" } },
  ]);
  expect(approvals).toEqual([]);
});

test("JSON pack reviews run without an approval callback", async () => {
  for (const rawArgs of [
    ["inspect", "github:fixture/tool@v1", ...user],
    ["update-review", "fixture/tool", ...user],
    ["restore-review", ...user],
  ]) {
    await runOutput(true, () => runCommand(pack, { rawArgs }));
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toHaveProperty("data");
    expect(process.exitCode).not.toBe(1);
  }
  expect(requests.map((request) => request.path)).toEqual(["/api/packs/inspect", "/api/packs/update", "/api/packs/restore"]);
});

test("install and cancel preserve distinct content-bound token inputs and native warnings", async () => {
  const install = await input({ token: "review-one", confirm: "review-one" });
  const cancel = await input({ token: "review-two" });
  registerLocalApproval(async () => true);
  await runCommand(pack, { rawArgs: ["install", "--input", install] });
  await runCommand(pack, { rawArgs: ["cancel", "--input", cancel] });
  expect(requests).toMatchObject([
    { method: "POST", path: "/api/packs/install", body: { token: "review-one", confirm: "review-one" } },
    { method: "POST", path: "/api/packs/cancel", body: { token: "review-two" } },
  ]);
  expect(log.mock.calls.every((call) => String(call[0]).includes("fixture warning"))).toBe(true);
});

test("settings-set transmits full optional enabled and config body under explicit target", async () => {
  registerLocalApproval(async () => true);
  for (const body of [{ enabled: false, config: { nested: { flag: true } } }, { enabled: true }, { config: {} }]) {
    await runCommand(pack, { rawArgs: ["settings-set", "fixture/tool", ...project, "--input", await input(body)] });
    expect(requests.at(-1)).toMatchObject({
      method: "PUT",
      path: "/api/packs/fixture/tool/settings",
      scope: "project",
      repo: "registered-fixture",
      body,
    });
  }
});

test("integration children preserve all views, value configuration and enabled booleans", async () => {
  const approvals: string[] = [];
  registerLocalApproval(async (request) => {
    approvals.push(request.operation);
    return true;
  });
  await runCommand(integration, { rawArgs: ["list", ...user] });
  await runCommand(integration, { rawArgs: ["get", "fixture.integration", ...project] });
  await runCommand(integration, {
    rawArgs: ["config-set", "fixture.integration", ...project, "--input", await input({ value: { feature: ["one", "two"] } })],
  });
  await runCommand(integration, { rawArgs: ["enable", "fixture.integration", ...user] });
  await runCommand(integration, { rawArgs: ["disable", "fixture.integration", ...project] });
  expect(requests.map(({ method, path }) => [method, path])).toEqual([
    ["GET", "/api/integrations"],
    ["GET", "/api/integrations/fixture.integration"],
    ["PUT", "/api/integrations/fixture.integration/config"],
    ["PATCH", "/api/integrations/fixture.integration"],
    ["PATCH", "/api/integrations/fixture.integration"],
  ]);
  expect(requests[2]).toMatchObject({ scope: "project", repo: "registered-fixture", body: { value: { feature: ["one", "two"] } } });
  expect(requests[3]?.body).toEqual({ enabled: true });
  expect(requests[4]?.body).toEqual({ enabled: false });
  expect(approvals).toEqual(["integration_config_set", "integration_enable"]);
});

test("unsafe exact ids and contradictory or incomplete scopes fail before HTTP", async () => {
  for (const id of ["fixture", "../tool", "fixture/../tool", "fixture/to%2fol", "fixture/a\\b", "/tool", "fixture/"]) {
    await expect(runCommand(pack, { rawArgs: ["get", id, ...user] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  }
  for (const scope of [
    ["--scope", "project"],
    ["--scope", "user", "--repo", "x"],
    ["--scope", "other"],
  ]) {
    await expect(runCommand(integration, { rawArgs: ["get", "fixture", ...scope] })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  }
  await expect(runCommand(integration, { rawArgs: ["get", "fixture%2fother", ...user] })).rejects.toMatchObject({
    code: "INVALID_ARGUMENT",
  });
  await expect(runCommand(integration, { rawArgs: ["list"] })).rejects.toThrow();
  expect(requests).toHaveLength(0);
});

test("invalid settings/config/token input is rejected locally without approval", async () => {
  const cases = [
    { command: pack, args: ["settings-set", "fixture/tool", ...user], bodies: [{}, { enabled: "false" }, { config: [] }, { extra: 1 }] },
    { command: integration, args: ["config-set", "fixture", ...user], bodies: [{}, { value: [] }, { value: {}, extra: 1 }] },
    { command: pack, args: ["install"], bodies: [{ token: "x" }, { token: "", confirm: "" }, { token: "x", confirm: "x", extra: true }] },
    { command: pack, args: ["cancel"], bodies: [{ token: 1 }, { token: "x", confirm: "x" }, { token: "x".repeat(4097) }] },
  ];
  let approvals = 0;
  registerLocalApproval(async () => {
    approvals++;
    return true;
  });
  for (const item of cases) {
    for (const body of item.bodies)
      await expect(runCommand(item.command, { rawArgs: [...item.args, "--input", await input(body)] })).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
  }
  expect(approvals).toBe(0);
  expect(requests).toHaveLength(0);
});

test("malformed, invalid UTF-8, unreadable and oversized input fail without HTTP", async () => {
  const file = join(dir, "broken.json");
  for (const bytes of ["{", new Uint8Array([255]), " ".repeat(262_145)]) {
    await writeFile(file, bytes);
    await expect(runCommand(pack, { rawArgs: ["cancel", "--input", file] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  await expect(runCommand(pack, { rawArgs: ["cancel", "--input", join(dir, "missing")] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(requests).toHaveLength(0);
});

test("no approval, denied approval and JSON mode cannot mutate sensitive settings", async () => {
  const commands = [
    { command: pack, args: ["install", "--input", await input({ token: "x", confirm: "x" })] },
    { command: integration, args: ["enable", "fixture", ...user] },
  ];
  for (const item of commands) {
    registerLocalApproval();
    await expect(runCommand(item.command, { rawArgs: item.args })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    registerLocalApproval(async () => false);
    await expect(runCommand(item.command, { rawArgs: item.args })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    registerLocalApproval(async () => true);
    await runOutput(true, () => runCommand(item.command, { rawArgs: item.args }));
    expect(log.mock.calls.at(-1)?.[0]).toContain("CONFIRMATION_REQUIRED");
  }
  expect(requests).toHaveLength(0);
});

test("server content mismatch errors retain details and are never retried", async () => {
  status = 409;
  registerLocalApproval(async () => true);
  await expect(
    runCommand(pack, { rawArgs: ["install", "--input", await input({ token: "review-one", confirm: "mismatch" })] }),
  ).rejects.toMatchObject({ status: 409, problems: ["content changed"] });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.body).toEqual({ token: "review-one", confirm: "mismatch" });
});

test("JSON reads record the full native result as one document", async () => {
  await runOutput(true, () => runCommand(integration, { rawArgs: ["get", "fixture", ...user] }));
  expect(log.mock.calls).toHaveLength(1);
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
    data: { path: "/api/integrations/fixture", reloadProblems: ["fixture warning"] },
  });
});

test("private redirected stdin supports explicit review tokens without literal token arguments", async () => {
  const code = `
    import { defineCommand, runCommand } from "citty";
    import { AriseApi } from ${JSON.stringify(new URL("./api.ts", import.meta.url).pathname)};
    import { packSurfaceCommands } from ${JSON.stringify(new URL("./extension-command.ts", import.meta.url).pathname)};
    import { registerLocalApproval } from ${JSON.stringify(new URL("./output.ts", import.meta.url).pathname)};
    registerLocalApproval(async () => true);
    const client = new AriseApi({
      baseUrl: "http://127.0.0.1:12345",
      fetchImpl: async (request, init) => Response.json({ body: JSON.parse(String(init?.body)) }),
    });
    await runCommand(defineCommand({ subCommands: packSurfaceCommands(client) }), { rawArgs: ["cancel", "--input", "-"] });
  `;
  const child = Bun.spawn([process.execPath, "--eval", code], {
    cwd: new URL("../", import.meta.url).pathname,
    env: {},
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(JSON.stringify({ token: "fixture-private-review" }));
  child.stdin.end();
  const [stdout, stderr, codeResult] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(stderr).toBe("");
  expect(codeResult).toBe(0);
  expect(JSON.parse(stdout)).toEqual({ body: { token: "fixture-private-review" } });
});
