import { afterEach, expect, mock, test } from "bun:test";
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

const projectWithDisabledPack = "configVersion: 1\npacks:\n  fixture/disabled: { enabled: false }\n";
const projectRawReplacement = "# Project replacement\nlimits: { maxConcurrent: 2 }\n";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup(projectYaml = "configVersion: 1\n") {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-yaml-"));
  const home = join(dir, "home");
  const repo = join(dir, "project");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(repo, ".arise"), { recursive: true });
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
  writeFileSync(join(repo, ".arise/config.yaml"), projectYaml);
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
  const onChange = mock(() => undefined);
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
    .route("/", opsRoutes({ engine, onChange }));
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  return { home, repo, rt, call, onChange };
}

test("rejects a mixed project config update without touching the file or notifying about a change", async () => {
  const ctx = setup(projectWithDisabledPack);
  const result = await ctx.call("PUT", `/config?scope=project&repo=${ctx.rt.id}`, {
    raw: projectRawReplacement,
    value: { limits: { maxConcurrent: 3 } },
  });

  expect(result.status).toBe(400);
  expect(result.data).toEqual({ error: "Provide exactly one of raw or value" });
  expect(readFileSync(join(ctx.repo, ".arise/config.yaml"))).toEqual(Buffer.from(projectWithDisabledPack));
  expect(ctx.onChange).not.toHaveBeenCalled();
});

test("requires exactly one update form for user config even when a supplied field is invalid", async () => {
  const ctx = setup();
  const path = "/config?scope=user";
  const configFile = join(ctx.home, "config.yaml");
  const before = readFileSync(configFile);

  for (const body of [{ raw: "model: test/new\n", value: null }, { raw: null, value: { model: "test/new" } }, {}]) {
    const result = await ctx.call("PUT", path, body);
    expect(result.status).toBe(400);
    expect(result.data).toEqual({ error: "Provide exactly one of raw or value" });
  }
  expect(readFileSync(configFile)).toEqual(before);
  expect(ctx.onChange).not.toHaveBeenCalled();
});

test("preserves disabled project packs on value-only updates and replaces exact YAML on raw-only updates", async () => {
  const ctx = setup(projectWithDisabledPack);
  const path = `/config?scope=project&repo=${ctx.rt.id}`;

  expect((await ctx.call("PUT", path, { value: { limits: { maxConcurrent: 3 } } })).status).toBe(200);
  expect((await ctx.call("GET", path)).data).toMatchObject({
    value: { limits: { maxConcurrent: 3 }, packs: { "fixture/disabled": { enabled: false } } },
  });
  expect(ctx.rt.config.limits.maxConcurrent).toBe(3);

  expect((await ctx.call("PUT", path, { raw: projectRawReplacement })).status).toBe(200);
  expect(readFileSync(join(ctx.repo, ".arise/config.yaml"))).toEqual(Buffer.from(projectRawReplacement));
  expect(ctx.rt.config.limits.maxConcurrent).toBe(2);
  expect(ctx.onChange).toHaveBeenCalledTimes(2);
});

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
