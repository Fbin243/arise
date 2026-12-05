import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeFakePorts } from "@arise/core";
import { parse } from "yaml";
import { extractInvocations } from "../../../../scripts/docs-commands.js";
import { ModuleHost } from "../app/module-host.js";
import { createEnv } from "../app/env.js";
import { QuestService } from "../app/quest-service.js";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { createApp } from "./app.js";
import { ApiAuth } from "./auth.js";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});

function setup(config: string) {
  const dir = mkdtempSync(join(tmpdir(), "arise-int-packs-"));
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.yaml"), config);
  const fake = makeFakePorts();
  const modules = new ModuleHost({ env: (name) => (name === "GITHUB_TOKEN" ? "test" : undefined) });
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    stopFile: join(dir, "STOP"),
    home,
    modules,
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  cleanup.push(() => {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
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
    stopFile: join(dir, "STOP"),
    integrations: modules,
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { authorization: "Bearer test-api-token", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  return { app, dir, home, call };
}

interface PackRow {
  id: string;
  status: string;
  enabled: boolean;
}

async function packNamed(call: ReturnType<typeof setup>["call"], id: string): Promise<PackRow | undefined> {
  const list = (await call("GET", "/packs")).data["packs"] as PackRow[];
  return list.find((pack) => pack.id === id);
}

function packsKey(home: string): Record<string, unknown> {
  const doc: unknown = parse(readFileSync(join(home, "config.yaml"), "utf8"));
  const packs = typeof doc === "object" && doc !== null && "packs" in doc ? doc.packs : undefined;
  return typeof packs === "object" && packs !== null ? (packs as Record<string, unknown>) : {};
}

const repoExample = "/absolute/path/to/repo";
const cliTimeoutMs = 15_000;
const guides = [
  {
    file: "docs/setup.md",
    examples: [
      "integration list --scope user",
      "integration enable code --scope user",
      "integration disable code --scope user",
      `repo add ${repoExample}`,
      `integration list --scope project --repo ${repoExample}`,
      `integration enable code --scope project --repo ${repoExample}`,
      `integration disable code --scope project --repo ${repoExample}`,
    ],
  },
  {
    file: "docs/packs.md",
    examples: ["integration enable code --scope user", "integration disable code --scope user", "integration list --scope user"],
  },
];

function guideExamples(file: string) {
  const source = readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8");
  return extractInvocations(file, source).filter(
    ({ words }) => words[0] === "integration" || words.join(" ") === `repo add ${repoExample}`,
  );
}

function fixtureCli(ctx: ReturnType<typeof setup>, origin: string) {
  const cli = fileURLToPath(new URL("../../../cli/src/main.ts", import.meta.url));
  return async (words: string[]) => {
    const child = Bun.spawn({
      cmd: [process.execPath, cli, ...words],
      cwd: ctx.dir,
      env: {
        HOME: ctx.dir,
        ARISE_HOME: ctx.home,
        ARISE_API_URL: origin,
        ARISE_API_TOKEN: "test-api-token",
        ARISE_TUNNEL: "none",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: cliTimeoutMs,
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { exitCode, signal: child.signalCode, stdout, stderr };
  };
}

function checkIntegrationExample(words: string[], configs: { user: string; project: string }) {
  const project = words.includes("project");
  const selected = project ? configs.project : configs.user;
  const other = project ? configs.user : configs.project;
  const selectedBefore = readFileSync(selected, "utf8");
  const otherBefore = readFileSync(other, "utf8");
  return (stdout: string) => {
    expect(readFileSync(other, "utf8")).toBe(otherBefore);
    const selectedAfter = readFileSync(selected, "utf8");
    if (words[1] === "list") {
      expect(selectedAfter).toBe(selectedBefore);
      expect(JSON.parse(stdout)).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: "code" })]) });
    } else {
      expect(selectedAfter).not.toBe(selectedBefore);
      expect(parse(selectedAfter)).toMatchObject({ modules: { code: { enabled: words[1] === "enable" } } });
    }
  };
}

function setupGuide() {
  const config = "configVersion: 1\nmodel: test/default\nmodules:\n  code: { enabled: false }\n";
  const ctx = setup(config);
  const repo = join(ctx.dir, "example repo");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  const initialized = Bun.spawnSync(["git", "init", "-q", repo], { timeout: 5_000, stderr: "pipe" });
  if (initialized.exitCode !== 0) throw new Error(`Fixture initialization failed: ${initialized.stderr.toString()}`);
  const configs = { user: join(ctx.home, "config.yaml"), project: join(repo, ".arise", "config.yaml") };
  writeFileSync(configs.project, config);
  return { ctx, repo, configs };
}

for (const { file, examples } of guides) {
  it(
    `runs the integration commands in ${file} through the CLI`,
    async () => {
      const invocations = guideExamples(file);
      expect(invocations.map(({ words }) => words.join(" "))).toEqual(examples);
      const { ctx, repo, configs } = setupGuide();
      const server = Bun.serve({ fetch: ctx.app.fetch, port: 0, hostname: "127.0.0.1" });
      try {
        const run = fixtureCli(ctx, server.url.origin);
        for (const { line, words } of invocations) {
          const command = `${file}:${line}: arise ${words.join(" ")}`;
          const check = checkIntegrationExample(words, configs);
          const { exitCode, signal, stdout, stderr } = await run(words.map((word) => (word === repoExample ? repo : word)));
          expect({ command, exitCode, signal, stderr }).toEqual({ command, exitCode: 0, signal: null, stderr: "" });
          if (words[0] === "integration") check(stdout);
        }
      } finally {
        await server.stop(true);
      }
    },
    examples.length * cliTimeoutMs + 10_000,
  );
}

describe("bundled packs follow their integration", () => {
  it("a disabled integration disables its bundled pack even when the pack entry only has config", async () => {
    const ctx = setup(
      "configVersion: 1\nmodel: test/default\nmodules:\n  code: { enabled: false }\npacks:\n  arise/code: { config: {} }\n",
    );
    expect((await ctx.call("GET", "/integrations/code")).data).toMatchObject({ enabled: false, status: "disabled" });
    expect(await packNamed(ctx.call, "arise/code")).toMatchObject({ enabled: false, status: "disabled" });
  });

  it("refuses to set enabled on a bundled pack but accepts its config", async () => {
    const ctx = setup("configVersion: 1\nmodel: test/default\n");
    const refused = await ctx.call("PUT", "/packs/arise/code/settings?scope=user", { enabled: false });
    expect(refused.status).toBe(409);
    expect(String(refused.data["error"])).toContain("PATCH /api/integrations/code");
    const accepted = await ctx.call("PUT", "/packs/arise/code/settings?scope=user", { config: {} });
    expect(accepted.status).toBe(200);
    expect(packsKey(ctx.home)["arise/code"]).toEqual({ config: {} });
    expect((await ctx.call("GET", "/integrations/code")).data).toMatchObject({ enabled: true });
  });

  it("toggling the integration removes a stale enabled override from the pack entry", async () => {
    const ctx = setup(
      "configVersion: 1\nmodel: test/default\nmodules:\n  code: { enabled: true }\npacks:\n  arise/code: { enabled: false, config: {} }\n  arise/github: { enabled: false }\n",
    );
    expect((await ctx.call("GET", "/integrations/code")).data).toMatchObject({ enabled: false });
    const patched = await ctx.call("PATCH", "/integrations/code?scope=user", { enabled: true });
    expect(patched.status).toBe(200);
    expect(packsKey(ctx.home)).toEqual({ "arise/code": { config: {} }, "arise/github": { enabled: false } });
    expect((await ctx.call("GET", "/integrations/code")).data).toMatchObject({ enabled: true });
    expect(await packNamed(ctx.call, "arise/code")).toMatchObject({ enabled: true, status: "active" });
    await ctx.call("PATCH", "/integrations/github?scope=user", { enabled: true });
    expect(packsKey(ctx.home)).toEqual({ "arise/code": { config: {} } });
  });

  it("exposes the bundled pack, conflicts and dependents on the integration view", async () => {
    const ctx = setup(
      "configVersion: 1\nmodel: test/default\nmodules:\n  code: { enabled: true }\npacks:\n  arise/code: { enabled: false }\n",
    );
    const code = (await ctx.call("GET", "/integrations/code")).data;
    expect(code).toMatchObject({
      enabled: false,
      enabledBy: "pack",
      pack: { id: "arise/code", enabled: false, status: "disabled" },
      dependents: [],
    });
    expect((code["conflicts"] as string[])[0]).toBe("packs.arise/code.enabled=false overrides modules.code.enabled=true");
    const github = (await ctx.call("GET", "/integrations/github")).data;
    expect(github).toMatchObject({ enabledBy: "module", conflicts: [], pack: { id: "arise/github" } });
    await ctx.call("PATCH", "/integrations/code?scope=user", { enabled: true });
    expect((await ctx.call("GET", "/integrations/code")).data).toMatchObject({ enabledBy: "module", conflicts: [], enabled: true });
    const list = (await ctx.call("GET", "/integrations")).data["items"] as Array<{ id: string; pack: unknown }>;
    expect(list.find((item) => item.id === "telegram")?.pack).toBeNull();
  });
});
