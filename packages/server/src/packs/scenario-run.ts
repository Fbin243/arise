import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScriptRunner } from "@arise/adapters";
import { RuntimeRegistry, makeFakePorts } from "@arise/core";
import { stringify } from "yaml";
import { findCron } from "../app/cron-jobs.js";
import { createEnv } from "../app/env.js";
import { QuestService, type ServiceOptions } from "../app/quest-service.js";
import { addWatch } from "../app/watch-ops.js";
import { handleHook } from "../app/webhook-router.js";
import { readProcessEnv } from "../boot/env.js";
import { type FakeRuntime, type Service, expand, fakeRuntime, startService } from "./scenario-fake.js";
import { check, checkState } from "./scenario-expect.js";
import type { Scenario, ScenarioAction } from "./scenario.js";

export interface ScenarioResult {
  name: string;
  ok: boolean;
  failures: string[];
  durationMs: number;
}

export type ServeApi = (engine: QuestService, dir: string) => (request: Request) => Response | Promise<Response>;

export interface RunContext {
  serve: ServeApi;
  install(home: string): Promise<void>;
  options: Pick<ServiceOptions, "packs">;
  packId: string;
}

const SETTLE_MS = 30_000;
const STABLE_ROUNDS = 4;

async function pump(engine: QuestService): Promise<void> {
  engine.outbox.drain();
  await engine.worker.tick(Date.now() + 1000);
  await engine.worker.idle();
  await engine.config.base.dispatcher.idle();
  await engine.automation.cron.idle();
  await engine.automation.watches.idle();
  await engine.automation.hooks.idle();
  await Bun.sleep(20);
}

function fingerprint(engine: QuestService): string {
  const { store } = engine;
  const quests = store.quests.ids().map((id) => {
    const q = store.quests.must(id);
    const steps = store.steps.list(id).map((s) => `${s.step_id}:${store.stepState.state(id, s.step_id) ?? s.status}`);
    return [id, q.completed, q.needs_human, steps];
  });
  return JSON.stringify([quests, store.jobs.due(Date.now() + 2000).length]);
}

async function settle(engine: QuestService): Promise<void> {
  const deadline = performance.now() + SETTLE_MS;
  let last = "";
  let stable = 0;
  while (stable < STABLE_ROUNDS) {
    if (performance.now() > deadline) throw new Error(`the scenario did not settle within ${String(SETTLE_MS / 1000)}s: ${last}`);
    await pump(engine);
    const now = fingerprint(engine);
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
}

interface Performer {
  engine: QuestService;
  services: ReadonlyMap<string, Service>;
}

async function decide(p: Performer, action: Extract<ScenarioAction, { decide: unknown }>): Promise<void> {
  const id = p.engine.store.quests.ids()[action.decide.quest - 1];
  if (id === undefined) throw new Error(`decide refers to quest #${String(action.decide.quest)} which does not exist`);
  const note = action.decide.note === undefined ? {} : { note: action.decide.note };
  await p.engine.commands.signal(id, { kind: "decide", quest: id, choice: action.decide.choice, ...note });
}

async function watch(p: Performer, action: Extract<ScenarioAction, { watch: unknown }>): Promise<void> {
  const params = Object.fromEntries(Object.entries(action.watch.params).map(([key, value]) => [key, expand(value, p.services)]));
  const { instance } = addWatch(p.engine, { watcher: action.watch.watcher, params, origin: "user" });
  for (let poll = 0; poll < action.watch.polls; poll++) {
    p.engine.automation.watches.trigger(instance);
    await settle(p.engine);
  }
}

function cron(p: Performer, action: Extract<ScenarioAction, { cron: unknown }>): void {
  const id = p.engine.config.base.pipeline.registries.cron.get(action.cron)?.id ?? action.cron;
  const job = findCron(p.engine.config, id);
  if (job === undefined) throw new Error(`unknown cron job ${action.cron}`);
  p.engine.automation.cron.trigger(job, "webhook");
}

async function webhook(p: Performer, action: Extract<ScenarioAction, { webhook: unknown }>): Promise<void> {
  const hook = action.webhook;
  const raw = typeof hook.body === "string" ? hook.body : JSON.stringify(hook.body);
  const headers: Record<string, string> = { "content-type": "application/json", ...hook.headers };
  if (hook.sign !== undefined) {
    const secret = p.engine.env(hook.sign.secret);
    if (secret === undefined) throw new Error(`scenario env ${hook.sign.secret} is not set`);
    headers[hook.sign.header.toLowerCase()] = `${hook.sign.prefix}${createHmac("sha256", secret).update(raw).digest("hex")}`;
  }
  const result = await handleHook(p.engine, hook.id, { headers, raw });
  const failed = hook.status === undefined ? result.status >= 300 : result.status !== hook.status;
  if (failed) throw new Error(`webhook ${hook.id} answered ${String(result.status)}: ${result.body}`);
}

async function perform(p: Performer, action: ScenarioAction): Promise<void> {
  if ("start" in action) {
    const { pipeline, prompt, facts, labels } = action.start;
    await p.engine.commands.start(null, prompt, { pipeline, facts, labels });
  } else if ("emit" in action) p.engine.bus.emit(action.emit.event, action.emit.payload, { source: "scenario" });
  else if ("decide" in action) await decide(p, action);
  else if ("watch" in action) await watch(p, action);
  else if ("cron" in action) cron(p, action);
  else await webhook(p, action);
}

function registerFakes(engine: QuestService, registry: RuntimeRegistry, fake: FakeRuntime): void {
  const { agents } = engine.config.base.pipeline.registries;
  const ids = [...agents.values()].map((a) => a.value.runtime);
  for (const id of ids) if (!registry.has(id)) registry.register(fake.runtime(id));
}

interface Boot {
  engine: QuestService;
  fake: FakeRuntime;
}

interface BootInput {
  scenario: Scenario;
  ctx: RunContext;
  dir: string;
  env: ReturnType<typeof createEnv>;
  stops: Array<() => void>;
}

function boot({ scenario, ctx, dir, env, stops }: BootInput): Boot {
  const ports = makeFakePorts();
  const registry = new RuntimeRegistry();
  const fake = fakeRuntime(scenario.agents);
  registry.register(fake.runtime("opencode"));
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: { ...ports.ports, script: createScriptRunner(() => env.inherited()) },
    stopFile: join(dir, "STOP"),
    home: join(dir, "home"),
    env,
    runtimes: () => registry,
    ...ctx.options,
  });
  stops.push(() => engine.close());
  engine.config.loadRepos();
  const server = Bun.serve({ fetch: ctx.serve(engine, dir), port: 0, hostname: "127.0.0.1" });
  stops.push(() => void server.stop(true));
  env.set("ARISE_API_URL", `http://127.0.0.1:${String(server.port)}`);
  const problems = engine.reloadAll();
  if (problems.length > 0) throw new Error(`the pack does not load:\n${problems.join("\n")}`);
  registerFakes(engine, registry, fake);
  return { engine, fake };
}

async function execute(
  { name, scenario }: { name: string; scenario: Scenario },
  ctx: RunContext,
  dir: string,
  stops: Array<() => void>,
): Promise<string[]> {
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const services = new Map(Object.entries(scenario.services).map(([key, spec]) => [key, startService(spec)] as const));
  stops.push(() => services.forEach((service) => service.stop()));
  await ctx.install(home);
  const packs = Object.keys(scenario.packConfig).length === 0 ? {} : { packs: { [ctx.packId]: { config: scenario.packConfig } } };
  writeFileSync(join(home, "config.yaml"), stringify({ configVersion: 1, model: "test/scenario", ...packs }));
  const given = Object.fromEntries(Object.entries(scenario.env).map(([key, value]) => [key, expand(value, services)]));
  const { engine, fake } = boot({ scenario, ctx, dir, env: createEnv({ ...readProcessEnv(), ...given }), stops });
  const requests = new Map([...services].map(([key, service]) => [key, service.requests]));
  await engine.recover();
  for (const [index, action] of scenario.run.entries()) {
    if ("checkpoint" in action) {
      if (index === 0) await settle(engine);
      const failures = checkState(engine, requests, action.checkpoint);
      if (failures.length > 0) return failures.map((failure) => `${name}: checkpoint at action ${String(index + 1)}: ${failure}`);
      continue;
    }
    await perform({ engine, services }, action);
    await settle(engine);
  }
  return check({ scenario, engine, services: requests, prompts: fake.prompts });
}

export async function runScenario(name: string, scenario: Scenario, ctx: RunContext): Promise<ScenarioResult> {
  const started = performance.now();
  const dir = mkdtempSync(join(tmpdir(), "arise-pack-test-"));
  const stops: Array<() => void> = [];
  let failures: string[] = [];
  try {
    failures = await execute({ name, scenario }, ctx, dir, stops);
  } catch (error) {
    failures = [error instanceof Error ? error.message : String(error)];
  } finally {
    for (const stop of stops.reverse()) stop();
    rmSync(dir, { recursive: true, force: true });
  }
  return { name, ok: failures.length === 0, failures, durationMs: Math.round(performance.now() - started) };
}
