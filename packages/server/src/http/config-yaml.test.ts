import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { makeFakePorts } from "@arise/core";
import { QuestService } from "../app/quest-service.js";
import { createEnv } from "../app/env.js";
import { HttpError } from "../app/registry-store.js";
import { ModuleHost } from "../app/module-host.js";
import { opsRoutes } from "./routes-ops.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-yaml-"));
  const home = join(dir, "home");
  const repo = join(dir, "project");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(repo, ".arise"), { recursive: true });
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
  writeFileSync(join(repo, ".arise/config.yaml"), "configVersion: 1\n");
  const fake = makeFakePorts();
  const engine = new QuestService({
    home,
    dbPath: ":memory:",
    stopFile: join(dir, "STOP"),
    ports: fake.ports,
    env: createEnv({}),
    modules: new ModuleHost({ env: (name) => (name === "GITHUB_TOKEN" ? "test" : undefined) }),
    runtimes: () => fake.runtimeRegistry,
  });
  cleanups.push(() => {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const rt = engine.config.registerRepo(repo);
  const app = new Hono()
    .onError(
      (error) =>
        new Response(
          JSON.stringify({
            error: error.message,
            problems: error instanceof HttpError ? error.problems : [],
          }),
          { status: error instanceof HttpError ? error.status : 500 },
        ),
    )
    .route("/", opsRoutes({ engine }));
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  return { home, repo, rt, call };
}

test("edits exact scoped YAML without rewriting comments, formatting or pack settings", async () => {
  const ctx = setup();
  const raw = '# My config\nconfigVersion: 1\nmodel: "test/default" # keep this\nlimits: { maxConcurrent: 4 }\npacks: {}\n';
  expect((await ctx.call("PUT", "/config?scope=user", { raw })).status).toBe(200);
  expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toBe(raw);
  expect((await ctx.call("GET", "/config?scope=user")).data).toMatchObject({ raw, exists: true, value: { limits: { maxConcurrent: 4 } } });
  const project = "# Project overrides\nlimits:\n  maxConcurrent: 2\n";
  expect((await ctx.call("PUT", `/config?scope=project&repo=${ctx.rt.id}`, { raw: project })).status).toBe(200);
  expect(readFileSync(join(ctx.repo, ".arise/config.yaml"), "utf8")).toBe(project);
  expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toBe(raw);
  expect(ctx.rt.config.limits.maxConcurrent).toBe(2);
});

test("rejects invalid YAML, duplicate keys, non-mappings and invalid config before writing", async () => {
  const ctx = setup();
  const before = readFileSync(join(ctx.home, "config.yaml"), "utf8");
  for (const raw of [
    "model: [",
    "model: a\nmodel: b\n",
    "- one\n",
    "null",
    "limits:\n  maxConcurrent: -1\n",
    "unknownSetting: true\n",
    "packs: []\n",
  ]) {
    const result = await ctx.call("PUT", "/config?scope=user", { raw });
    expect(result.status).toBe(422);
    expect(result.data).toMatchObject({ problems: expect.any(Array) });
    expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toBe(before);
  }
  expect((await ctx.call("PUT", "/config?scope=user", { raw: "# Empty overrides\n" })).status).toBe(200);
  expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toBe("# Empty overrides\n");
});

test("opens a not-yet-created config as an empty YAML document and keeps object saves compatible", async () => {
  const ctx = setup();
  rmSync(join(ctx.repo, ".arise/config.yaml"));
  const result = await ctx.call("GET", `/config?scope=project&repo=${ctx.rt.id}`);
  expect(result.status).toBe(200);
  expect(result.data).toMatchObject({ exists: false, raw: "", value: {} });
  expect((await ctx.call("PUT", "/config?scope=user", { value: { model: "test/new" } })).status).toBe(200);
  expect((await ctx.call("GET", "/config?scope=user")).data).toMatchObject({ value: { model: "test/new" } });
});

test("CLI policy reads remain user-scoped and reflect grants and revocation immediately", async () => {
  const ctx = setup();
  const granted = { cli: { unattendedOperations: ["quest_start", "cron_run"] } };
  expect((await ctx.call("PUT", `/config?scope=project&repo=${ctx.rt.id}`, { value: granted })).status).toBe(200);
  expect((await ctx.call("GET", "/config?scope=user")).data).toMatchObject({
    scope: "user",
    repo: null,
    value: { configVersion: 1, model: "test/default" },
    effective: { cli: { unattendedOperations: [] } },
  });
  expect((await ctx.call("PUT", "/config?scope=user", { value: granted })).status).toBe(200);
  expect((await ctx.call("GET", "/config?scope=user")).data).toMatchObject({
    scope: "user",
    repo: null,
    value: granted,
  });
  expect((await ctx.call("PUT", "/config?scope=user", { value: { cli: { unattendedOperations: [] } } })).status).toBe(200);
  expect((await ctx.call("GET", "/config?scope=user")).data).toMatchObject({
    value: { cli: { unattendedOperations: [] } },
  });
  expect((await ctx.call("PUT", "/config?scope=user", { value: { cli: { unattendedOperations: true } } })).status).toBe(422);
});
