import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createScriptRunner } from "@arise/adapters";
import { makeFakePorts } from "@arise/core";
import { API_VERSION } from "@arise/sdk";
import { ModuleHost } from "../app/module-host.js";
import { createEnv } from "../app/env.js";
import { QuestService } from "../app/quest-service.js";
import { readProcessEnv } from "../boot/env.js";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { helloFiles } from "../packs/hello-pack.js";
import { type Fixture, fixture, manifestText, remote, runGit, writeTree } from "../packs/test-support.js";
import { createApp } from "./app.js";
import { ApiAuth } from "./auth.js";
import { nativeApi, nativeMcp } from "../../../../tests/fixtures/agent-native-semantics.js";
import { installDir, lockPathOf, readScopeLock } from "../packs/store.js";

const engines: QuestService[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.close();
});

interface Ctx {
  f: Fixture;
  engine: QuestService;
  api: ReturnType<typeof nativeApi>;
  call(method: string, path: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> }>;
}

function setup(indexes: string[] = [], modules?: ModuleHost): Ctx {
  const f = fixture();
  const fake = makeFakePorts();
  const env = createEnv(readProcessEnv());
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: { ...fake.ports, script: createScriptRunner(() => env.inherited()) },
    stopFile: join(f.root, "STOP"),
    home: f.home,
    ...(modules === undefined ? {} : { modules }),
    env,
    runtimes: () => fake.runtimeRegistry,
    packs: { githubBase: `file://${f.base}`, indexes },
  });
  engines.push(engine);
  engine.config.loadRepos();
  engine.config.registerRepo(f.project);
  engine.reloadAll();
  const app = createApp({
    auth: new ApiAuth("test-api-token"),
    engine,
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: () => Promise.reject(new Error("unused")),
      oauthStatus: () => Promise.reject(new Error("unused")),
      completeOauth: () => Promise.resolve(),
    },
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: join(f.root, "STOP"),
  });
  return {
    f,
    engine,
    api: nativeApi(app),
    async call(method, path, body) {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { authorization: "Bearer test-api-token", "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    },
  };
}

function demoModules(): ModuleHost {
  return new ModuleHost({ builtins: [{ def: { id: "demo", apiVersion: API_VERSION }, assets: "" }], env: () => undefined });
}

async function addHello(ctx: Ctx, scope = "") {
  remote(ctx.f, "acme/hello", [{ files: helloFiles(), tag: "v1.0.0" }]);
  const inspected = await ctx.call("POST", "/packs/inspect", {
    source: "github:acme/hello@v1.0.0",
    ...(scope === "" ? {} : { scope, repo: ctx.f.project }),
  });
  const token = String(inspected.data["token"]);
  const done = await ctx.call("POST", "/packs/install", { token, confirm: token });
  return { inspected, done };
}

function removalFixtures(ctx: Ctx) {
  remote(ctx.f, "acme/lib", [{ files: { "arise-pack.yaml": manifestText({ id: "acme/lib" }) }, tag: "v1.0.0" }]);
  remote(ctx.f, "acme/app", [
    {
      files: { "arise-pack.yaml": manifestText({ id: "acme/app", requires: { packs: { "acme/lib": "^1.0" } } }) },
      tag: "v1.0.0",
    },
  ]);
}

async function installRemovalFixture(ctx: Ctx, id: string, scope: "user" | "project") {
  const inspected = await ctx.call("POST", "/packs/inspect", { source: `github:${id}@v1.0.0`, scope, repo: ctx.f.project });
  expect(inspected.status).toBe(200);
  const token = inspected.data["token"];
  const installed = await ctx.call("POST", "/packs/install", { token, confirm: token });
  expect(installed.status).toBe(200);
  expect(installed.data["installed"]).toEqual([`${id}@1.0.0`]);
}

describe("packs api", () => {
  test("inspect shows the trust report, install needs the matching token, list and get show the pack", async () => {
    const ctx = setup();
    remote(ctx.f, "acme/hello", [{ files: helloFiles(), tag: "v1.0.0" }]);
    const inspected = await ctx.call("POST", "/packs/inspect", { source: "github:acme/hello@v1.0.0" });
    expect(inspected.status).toBe(200);
    const [planned] = inspected.data["packs"] as Array<{ report: { scripts: unknown[]; unsandboxed: string } }>;
    expect(planned?.report.scripts).toHaveLength(2);
    expect(planned?.report.unsandboxed).toContain("does not sandbox");
    const token = String(inspected.data["token"]);
    expect((await ctx.call("POST", "/packs/install", { token, confirm: "sha256:nope" })).status).toBe(422);
    const done = await ctx.call("POST", "/packs/install", { token, confirm: token });
    expect(done.status).toBe(200);
    expect(done.data["installed"]).toEqual(["acme/hello@1.0.0"]);
    expect(done.data["reloadProblems"]).toEqual([]);
    const list = await ctx.call("GET", "/packs");
    expect(
      (list.data["packs"] as Array<{ id: string; status: string; origin: string }>).filter((p) => p.id === "acme/hello"),
    ).toMatchObject([{ status: "active", origin: "pack:acme/hello@1.0.0" }]);
    const one = await ctx.call("GET", "/packs/acme/hello");
    expect(one.data).toMatchObject({
      id: "acme/hello",
      tier: "user",
      source: "github:acme/hello@v1.0.0",
      provides: { pipelines: ["greet"] },
    });
    expect((await ctx.call("GET", "/packs/acme/ghost")).status).toBe(404);
    expect((await ctx.call("POST", "/packs/install", { token, confirm: token })).status).toBe(404);
    const pipelines = await ctx.call("GET", `/pipelines/${encodeURIComponent("acme/hello:greet")}`);
    expect(pipelines.status).toBe(200);
    expect(pipelines.data).toMatchObject({ id: "acme/hello:greet", origin: "pack:acme/hello@1.0.0" });
  });

  test("settings validate the config against the manifest schema and persist under packs:", async () => {
    const ctx = setup();
    await addHello(ctx);
    const bad = await ctx.call("PUT", "/packs/acme/hello/settings?scope=user", { config: { queue: 7 } });
    expect(bad.status).toBe(422);
    expect(bad.data["problems"]).toEqual([expect.stringContaining("config /queue")]);
    const ok = await ctx.call("PUT", "/packs/acme/hello/settings?scope=user", { config: { queue: "vip" } });
    expect(ok.status).toBe(200);
    expect((await ctx.call("GET", "/packs/acme/hello")).data["config"]).toEqual({ queue: "vip" });
    const off = await ctx.call("PUT", "/packs/acme/hello/settings?scope=user", { enabled: false });
    expect(off.data["ok"]).toBe(true);
    expect((await ctx.call("GET", "/packs/acme/hello")).data).toMatchObject({
      enabled: false,
      status: "disabled",
      config: { queue: "vip" },
    });
    expect((await ctx.call("PUT", "/packs/acme/ghost/settings?scope=user", { enabled: true })).status).toBe(404);
    const validated = await ctx.call("POST", "/registry/validate", { scope: "user" });
    expect(validated.data["ok"]).toBe(true);
  });

  test("project scope installs into the repository and remove, verify and outdated work", async () => {
    const ctx = setup();
    const { done } = await addHello(ctx, "project");
    expect(done.status).toBe(200);
    const packs = (await ctx.call("GET", `/packs?repo=${encodeURIComponent(ctx.f.project)}`)).data["packs"] as Array<{
      id: string;
      tier: string;
    }>;
    expect(packs.find((p) => p.id === "acme/hello")?.tier).toBe("project");
    expect((await ctx.call("GET", `/packs/verify?scope=project&repo=${encodeURIComponent(ctx.f.project)}`)).data["results"]).toMatchObject([
      { id: "acme/hello", ok: true },
    ]);
    expect((await ctx.call("GET", `/packs/outdated?scope=project&repo=${encodeURIComponent(ctx.f.project)}`)).data["items"]).toMatchObject([
      { newer: false },
    ]);
    const removed = await ctx.call("DELETE", `/packs/acme/hello?scope=project&repo=${encodeURIComponent(ctx.f.project)}`);
    expect(removed.data["removed"]).toEqual(["acme/hello"]);
    expect((await ctx.call("DELETE", `/packs/acme/hello?scope=project&repo=${encodeURIComponent(ctx.f.project)}`)).status).toBe(422);
  });

  test("user removal protects dependencies locked by a registered project", async () => {
    const ctx = setup();
    const { f } = ctx;
    removalFixtures(ctx);
    const packs = [
      ["acme/lib", "user"],
      ["acme/app", "project"],
    ] as const;
    for (const [id, scope] of packs) {
      await installRemovalFixture(ctx, id, scope);
    }
    const projectLock = readScopeLock(f.projectScope);
    expect(projectLock.packs["acme/app"]?.dependencies).toEqual({ "acme/lib": "1.0.0" });
    expect(projectLock.packs["acme/lib"]).toBeUndefined();
    expect(existsSync(installDir(f.projectScope, "acme/lib", "1.0.0"))).toBe(false);

    const userLockPath = lockPathOf(f.user);
    const projectLockPath = lockPathOf(f.projectScope);
    const beforeUser = readFileSync(userLockPath, "utf8");
    const beforeProject = readFileSync(projectLockPath, "utf8");
    const rejected = await ctx.call("DELETE", "/packs/acme/lib");
    expect(rejected.status).toBe(422);
    expect(rejected.data["error"]).toBe("acme/lib is required by acme/app");
    const otherRepo = join(f.root, "other");
    writeTree(join(otherRepo, ".arise"), { "config.yaml": "configVersion: 1\n" });
    ctx.engine.config.registerRepo(otherRepo);
    expect(await ctx.call("DELETE", `/packs/acme/lib?repo=${encodeURIComponent(otherRepo)}`)).toEqual(rejected);

    for (const [id, tier] of packs) {
      const found = await ctx.call("GET", `/packs/${id}?repo=${encodeURIComponent(f.project)}`);
      expect(found.status).toBe(200);
      expect(found.data).toMatchObject({ id, version: "1.0.0", tier, status: "active" });
    }
    expect(readFileSync(userLockPath, "utf8")).toBe(beforeUser);
    expect(readFileSync(projectLockPath, "utf8")).toBe(beforeProject);

    expect((await addHello(ctx)).done.status).toBe(200);
    const removed = await ctx.call("DELETE", "/packs/acme/hello");
    expect(removed.status).toBe(200);
    expect(removed.data["removed"]).toEqual(["acme/hello"]);
    expect(readFileSync(userLockPath, "utf8")).toBe(beforeUser);
    expect(readFileSync(projectLockPath, "utf8")).toBe(beforeProject);

    const forced = await ctx.call("DELETE", "/packs/acme/lib?force=true");
    expect(forced.status).toBe(200);
    expect(forced.data["removed"]).toEqual(["acme/lib"]);
    expect((await ctx.call("GET", `/packs/acme/lib?repo=${encodeURIComponent(f.project)}`)).status).toBe(404);
    expect(readFileSync(projectLockPath, "utf8")).toBe(beforeProject);
  });

  test("user removal protects the fallback library when the project copy is only locked", async () => {
    const ctx = setup();
    const { f } = ctx;
    removalFixtures(ctx);
    await installRemovalFixture(ctx, "acme/lib", "user");
    await installRemovalFixture(ctx, "acme/lib", "project");
    await installRemovalFixture(ctx, "acme/app", "project");
    const projectLib = installDir(f.projectScope, "acme/lib", "1.0.0");
    rmSync(projectLib, { recursive: true });
    ctx.engine.reloadAll();

    const projectLock = readScopeLock(f.projectScope);
    const userLockPath = lockPathOf(f.user);
    const projectLockPath = lockPathOf(f.projectScope);
    const beforeUser = readFileSync(userLockPath, "utf8");
    const beforeProject = readFileSync(projectLockPath, "utf8");
    expect(projectLock.packs["acme/lib"]?.version).toBe("1.0.0");
    expect(projectLock.packs["acme/app"]?.dependencies).toEqual({ "acme/lib": "1.0.0" });
    expect(existsSync(projectLib)).toBe(false);
    const repo = encodeURIComponent(f.project);
    const available = await ctx.call("GET", `/packs/acme/lib?repo=${repo}`);
    expect(available).toMatchObject({ status: 200, data: { tier: "user", status: "active" } });

    expect(await ctx.call("DELETE", "/packs/acme/lib")).toEqual({
      status: 422,
      data: { error: "acme/lib is required by acme/app" },
    });
    expect(await ctx.call("GET", `/packs/acme/lib?repo=${repo}`)).toEqual(available);
    expect((await ctx.call("GET", `/packs/acme/app?repo=${repo}`)).status).toBe(200);
    expect(readFileSync(userLockPath, "utf8")).toBe(beforeUser);
    expect(readFileSync(projectLockPath, "utf8")).toBe(beforeProject);
  });

  test("update and restore return an inspection for the user to confirm", async () => {
    const ctx = setup();
    await addHello(ctx);
    expect((await ctx.call("POST", "/packs/update", { id: "acme/hello" })).status).toBe(422);
    const repo = join(ctx.f.base, "acme", "hello.git");
    writeTree(repo, {
      "arise-pack.yaml": manifestText({
        id: "acme/hello",
        version: "1.1.0",
        config: { type: "object", properties: { queue: { type: "string", default: "support" } }, additionalProperties: false },
      }),
    });
    runGit(repo, "add", "-A");
    runGit(repo, "commit", "-q", "-m", "1.1.0");
    runGit(repo, "tag", "v1.1.0");
    const update = await ctx.call("POST", "/packs/update", { id: "acme/hello" });
    expect(update.status).toBe(200);
    expect((update.data["packs"] as Array<{ status: string; changes: unknown[] }>)[0]).toMatchObject({ status: "update" });
    await ctx.call("POST", "/packs/cancel", { token: update.data["token"] });
    expect((await ctx.call("POST", "/packs/restore", {})).data).toEqual({ upToDate: true });
    const bad = await ctx.call("POST", "/packs/inspect", { source: "--upload-pack=x" });
    expect(bad.status).toBe(422);
  });

  test("MCP uses native local-fixture inspect update restore and one-use installation tokens", async () => {
    const ctx = setup();
    const mcp = await nativeMcp(ctx.api);
    try {
      remote(ctx.f, "acme/hello", [{ files: helloFiles(), tag: "v1.0.0" }]);
      const inspection = await mcp.data("arise_pack_inspect", { scope: "user", source: "github:acme/hello@v1.0.0" });
      const token = inspection["token"];
      if (typeof token !== "string") throw new Error("Missing native inspection token");
      const bad = { token, confirm: "wrong-token" };
      expect((await mcp.client.callTool({ name: "arise_pack_install", arguments: bad })).isError).toBe(true);
      expect(await mcp.data("arise_pack_install", { token, confirm: token })).toMatchObject({
        installed: ["acme/hello@1.0.0"],
      });
      const reused = { token, confirm: token };
      expect((await mcp.client.callTool({ name: "arise_pack_install", arguments: reused })).structuredContent).toMatchObject({
        error: { httpStatus: 404 },
      });
      const repo = join(ctx.f.base, "acme", "hello.git");
      writeTree(repo, { "arise-pack.yaml": manifestText({ id: "acme/hello", version: "1.1.0" }) });
      runGit(repo, "add", "-A");
      runGit(repo, "commit", "-q", "-m", "fixture-update");
      runGit(repo, "tag", "v1.1.0");
      const update = await mcp.data("arise_pack_update_review", { scope: "user", id: "acme/hello" });
      const updateToken = update["token"];
      if (typeof updateToken !== "string") throw new Error("Missing native update inspection");
      expect(await mcp.data("arise_pack_install", { token: updateToken, confirm: updateToken })).toMatchObject({
        installed: ["acme/hello@1.1.0"],
      });
      expect(await mcp.data("arise_pack_get", { id: "acme/hello" })).toMatchObject({ version: "1.1.0" });
      expect(await mcp.data("arise_pack_restore_review", { scope: "user" })).toEqual({ upToDate: true });
      rmSync(installDir(ctx.f.user, "acme/hello", "1.1.0"), { recursive: true, force: true });
      const restoration = await mcp.data("arise_pack_restore_review", { scope: "user" });
      const restoreToken = restoration["token"];
      if (typeof restoreToken !== "string") throw new Error("Missing native restoration inspection");
      expect(await mcp.data("arise_pack_install", { token: restoreToken, confirm: restoreToken })).toMatchObject({
        installed: ["acme/hello@1.1.0"],
      });
      expect(await mcp.data("arise_pack_verify", { scope: "user" })).toMatchObject({ results: [{ id: "acme/hello", ok: true }] });
      const cancelled = await mcp.data("arise_pack_inspect", { scope: "user", source: "github:acme/hello@v1.0.0" });
      const cancelledToken = cancelled["token"];
      if (typeof cancelledToken !== "string") throw new Error("Missing cancellation inspection");
      expect(await mcp.data("arise_pack_cancel", { token: cancelledToken })).toMatchObject({ ok: true });
      expect(
        (await mcp.client.callTool({ name: "arise_pack_install", arguments: { token: cancelledToken, confirm: cancelledToken } })).isError,
      ).toBe(true);
    } finally {
      await mcp.close();
    }
  });

  test("tools validate, test and publish run on a pack directory", async () => {
    const ctx = setup();
    const dir = join(ctx.f.root, "mine");
    writeTree(dir, {
      ...helloFiles(),
      "tests/t.yaml":
        "run:\n  - start: { pipeline: greet, facts: { who: Ada } }\nexpect:\n  quests:\n    - { pipeline: greet, completed: true, outputs: { say: { greeting: hello Ada } } }\n",
    });
    expect((await ctx.call("POST", "/packs/validate", { path: dir })).data).toMatchObject({ ok: true });
    const tested = await ctx.call("POST", "/packs/test", { path: dir });
    expect(tested.data).toMatchObject({ ok: true, results: [{ name: "t.yaml", ok: true }] });
    expect((await ctx.call("POST", "/packs/publish", { path: dir, dryRun: true })).data).toMatchObject({ ok: false });
    expect((await ctx.call("POST", "/packs/validate", { path: join(ctx.f.root, "absent") })).status).toBe(404);
  });

  test("search reads the configured indexes", async () => {
    const dir = join(setup().f.root, "idx");
    writeTree(dir, { "i.json": JSON.stringify({ version: 1, packs: [{ id: "acme/hello", source: "github:acme/hello@v1" }] }) });
    const ctx = setup([join(dir, "i.json")]);
    const found = await ctx.call("GET", "/packs/search?q=hello&github=false");
    expect(found.data["results"]).toMatchObject([{ id: "acme/hello" }]);
    const extra = await ctx.call("GET", `/packs/search?github=false&index=${encodeURIComponent(join(dir, "missing.json"))}`);
    expect(extra.data["problems"]).toHaveLength(1);
  });

  async function installNeeding(ctx: Ctx, integration: string) {
    remote(ctx.f, "acme/needs", [
      { files: { "arise-pack.yaml": manifestText({ id: "acme/needs", requires: { integrations: [integration] } }) }, tag: "v1.0.0" },
    ]);
    const inspected = await ctx.call("POST", "/packs/inspect", { source: "github:acme/needs@v1.0.0" });
    return { inspected, token: String(inspected.data["token"]) };
  }

  test("a pack that requires an unknown integration cannot be installed", async () => {
    const ctx = setup();
    const { inspected, token } = await installNeeding(ctx, "ghost");
    const [planned] = inspected.data["packs"] as Array<{ report: { integrations: string[]; problems: string[] } }>;
    expect(planned?.report.integrations).toEqual(["ghost"]);
    expect(planned?.report.problems.join("\n")).toContain("requires integration ghost, which does not exist");
    expect((await ctx.call("POST", "/packs/install", { token, confirm: token })).status).not.toBe(200);
  });

  test("a pack that requires a disabled integration gets a warning and fails verify", async () => {
    const ctx = setup([], demoModules());
    const { inspected, token } = await installNeeding(ctx, "demo");
    const [planned] = inspected.data["packs"] as Array<{ report: { warnings: string[] } }>;
    expect(planned?.report.warnings).toEqual([]);
    const installed = await ctx.call("POST", "/packs/install", { token, confirm: token });
    expect(installed.status).toBe(200);
    expect((await ctx.call("GET", "/packs/verify?scope=user")).data["results"]).toMatchObject([
      { id: "acme/needs", ok: true, integrations: [{ id: "demo", state: "ok" }] },
    ]);
    writeTree(ctx.f.home, { "config.yaml": "configVersion: 1\nmodules:\n  demo: { enabled: false }\n" });
    ctx.engine.reloadAll();
    const pack = (await ctx.call("GET", "/packs/acme/needs")).data;
    expect(pack).toMatchObject({ status: "active", problems: [] });
    expect((pack["warnings"] as string[]).join("\n")).toContain("requires integration demo, which is not active");
    const verified = (await ctx.call("GET", "/packs/verify?scope=user")).data["results"];
    expect(verified).toMatchObject([{ id: "acme/needs", ok: false, integrations: [{ id: "demo", state: "disabled" }] }]);
  });
});
