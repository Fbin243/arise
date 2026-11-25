import { createHmac } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScriptRunner } from "@arise/adapters";
import { RuntimeRegistry, makeFakePorts } from "@arise/core";
import { ApiAuth, QuestService, createApp, createEnv, createWebhookApp, readProcessEnv } from "@arise/server";
import { registerDeclaredRuntimes } from "../packages/server/src/boot/runtime-setup.js";
import { ActivityHub } from "../packages/server/src/infra/activity.js";
import { ChangeBroadcaster } from "../packages/server/src/infra/cdc.js";

export const ROOT = join(import.meta.dir, "..");
export const PYTHON = Bun.which("python3");

export function readEnv(name: string): string {
  return readProcessEnv()[name] ?? "";
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Recorded {
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface Recorder {
  url: string;
  posts: Recorded[];
  stop(): void;
}

export function startRecorder(): Recorder {
  const posts: Recorded[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body: unknown = await request.json();
      const record = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      posts.push({ path: new URL(request.url).pathname, headers: Object.fromEntries(request.headers.entries()), body: record });
      return Response.json({ ok: true });
    },
  });
  return { url: `http://127.0.0.1:${String(server.port)}`, posts, stop: () => void server.stop(true) };
}

export const PACKS_ROOT = join(ROOT, "examples", "packs");
export const PACK_OWNER = "Fbin243";
export const PACK_REPO = "arise-packs";
export const PACK_TAG = "v1.0.2";

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(["git", ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "arise",
      GIT_AUTHOR_EMAIL: "arise@example.com",
      GIT_COMMITTER_NAME: "arise",
      GIT_COMMITTER_EMAIL: "arise@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
  });
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

export interface SampleRemote {
  base: string;
  commit: string;
}

export function sampleRemote(dir: string): SampleRemote {
  const base = join(dir, "remote");
  const repo = join(base, PACK_OWNER, `${PACK_REPO}.git`);
  mkdirSync(repo, { recursive: true });
  cpSync(PACKS_ROOT, repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "sample packs");
  git(repo, "tag", PACK_TAG);
  return { base: `file://${base}`, commit: git(repo, "rev-parse", "HEAD") };
}

export function packSource(name: string): string {
  return `github:${PACK_OWNER}/${PACK_REPO}/${name}@${PACK_TAG}`;
}

export interface Api {
  url: string;
  stop(): void;
}

export function startApi(handle: (url: URL) => unknown | Promise<unknown>): Api {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      return Response.json(await handle(new URL(request.url)));
    },
  });
  return { url: `http://127.0.0.1:${String(server.port)}`, stop: () => void server.stop(true) };
}

export function sign(secret: string, raw: string): string {
  return `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

type AgentRuntime = Parameters<RuntimeRegistry["register"]>[0];

export interface RigOptions {
  example: string;
  runtimes: AgentRuntime[];
  env: Record<string, string>;
  packs?: string[];
  config?: string;
  remote?: SampleRemote;
}

export interface Rig {
  dir: string;
  home: string;
  engine: QuestService;
  env: ReturnType<typeof createEnv>;
  fake: ReturnType<typeof makeFakePorts>;
  url: string;
  post(path: string, body: unknown, headers?: Record<string, string>): Promise<Response>;
  pump(): Promise<void>;
  until(done: () => boolean, label: string): Promise<void>;
  close(): void;
}

const UNTIL_TIMEOUT_MS = 20_000;

export const E2E_TIMEOUT_MS = 40_000;

export async function bootExample(options: RigOptions): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), `arise-example-${options.example}-`));
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const packs = options.packs ?? [];
  if (options.packs === undefined) cpSync(join(ROOT, "examples", options.example), home, { recursive: true });
  else writeFileSync(join(home, "config.yaml"), `model: test/default\n${options.config ?? "configVersion: 1\n"}`);
  const remote = options.packs === undefined ? undefined : (options.remote ?? sampleRemote(dir));
  const env = createEnv({ ...readProcessEnv(), ...options.env, ARISE_API_TOKEN: "example-api-token" });
  const fake = makeFakePorts();
  const registry = new RuntimeRegistry();
  for (const runtime of options.runtimes) registry.register(runtime);
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: { ...fake.ports, script: createScriptRunner(() => env.inherited()) },
    stopFile: join(dir, "STOP"),
    home,
    env,
    runtimes: () => registry,
    ...(remote === undefined ? {} : { packs: { githubBase: remote.base } }),
  });
  engine.config.loadRepos();
  const problems = engine.reloadAll();
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const declare = () =>
    registerDeclaredRuntimes(
      engine.agentRuntimes(),
      engine.config.baseRegistries,
      (name) => engine.env(name),
      () => env.inherited(),
    );
  declare();
  await engine.reconcileIntegrations();
  await engine.recover();
  const app = createApp({
    auth: new ApiAuth("example-api-token"),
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
    onRegistryChange: declare,
  });
  const server = Bun.serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  const webhooks = Bun.serve({ fetch: createWebhookApp(engine).fetch, port: 0, hostname: "127.0.0.1" });
  const url = `http://127.0.0.1:${String(server.port)}`;
  for (const name of packs) await installPack(url, packSource(name));
  const pump = async () => {
    engine.outbox.drain();
    await engine.worker.tick(Date.now() + 1000);
    await engine.worker.idle();
    await engine.config.base.dispatcher.idle();
    await engine.automation.cron.idle();
    await engine.automation.watches.idle();
    await engine.automation.hooks.idle();
    await sleep(25);
  };
  return {
    dir,
    home,
    engine,
    env,
    fake,
    url,
    post: (path, body, headers = {}) =>
      fetch(`${path.startsWith("/hooks/") ? webhooks.url.origin : url}${path}`, {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
        headers: { authorization: "Bearer example-api-token", ...headers },
      }),
    pump,
    async until(done, label) {
      const deadline = performance.now() + UNTIL_TIMEOUT_MS;
      while (!done()) {
        if (performance.now() > deadline) throw new Error(`timed out waiting for ${label}: ${diagnosis(engine)}`);
        await pump();
      }
    },
    close() {
      void server.stop(true);
      void webhooks.stop(true);
      engine.close();
    },
  };
}

export async function installPack(url: string, source: string, scope: Record<string, string> = {}): Promise<string[]> {
  const inspected = await fetch(`${url}/api/packs/inspect`, {
    method: "POST",
    body: JSON.stringify({ source, ...scope }),
    headers: { authorization: "Bearer example-api-token" },
  });
  const view = (await inspected.json()) as { token?: string; problems?: string[]; error?: string };
  if (view.token === undefined) throw new Error(`inspect ${source}: ${view.error ?? "no token"}`);
  if ((view.problems ?? []).length > 0) throw new Error(`blocked ${source}: ${(view.problems ?? []).join("; ")}`);
  const installed = await fetch(`${url}/api/packs/install`, {
    method: "POST",
    body: JSON.stringify({ token: view.token, confirm: view.token }),
    headers: { authorization: "Bearer example-api-token" },
  });
  const done = (await installed.json()) as { installed?: string[]; reloadProblems?: string[]; error?: string };
  if (done.installed === undefined) throw new Error(`install ${source}: ${done.error ?? "failed"}`);
  if ((done.reloadProblems ?? []).length > 0) throw new Error(`install ${source}: ${(done.reloadProblems ?? []).join("; ")}`);
  return done.installed;
}

function diagnosis(engine: QuestService): string {
  const { store } = engine;
  return JSON.stringify({
    problems: engine.config.baseProblems,
    quests: store.quests.all().map((q) => ({
      id: q.id,
      completed: q.completed,
      blocked: q.needs_human,
      steps: store.steps.list(q.id).map((s) => `${s.step_id}:${s.status}:${s.detail ?? ""}`),
    })),
    due: store.jobs.due(Date.now() + 3_600_000).map((j) => ({ kind: j.kind, attempts: j.attempts, error: j.lastError })),
    failed: store.jobs.failed().map((j) => ({ kind: j.kind, error: j.lastError })),
  });
}

export function stepStates(engine: QuestService, questId: string): Record<string, string> {
  return Object.fromEntries(
    engine.store.steps.list(questId).map((s) => [s.step_id, engine.store.stepState.state(questId, s.step_id) ?? s.status]),
  );
}

export interface SkewedClock {
  jumpTo(at: number): void;
  restore(): void;
}

export function skewedClock(): SkewedClock {
  const real = Date.now;
  let skew = 0;
  Date.now = () => real() + skew;
  return {
    jumpTo(at) {
      skew = Math.max(skew, at - real());
    },
    restore() {
      Date.now = real;
    },
  };
}
