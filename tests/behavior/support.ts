import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type FakeOptions, type QuestRow, makeFakePorts } from "@arise/core";
import { QuestService, createEnv } from "@arise/server";

export const WORKER_BOT = "id: worker\nmodel: test/work\npermissions:\n  workspace: write\n";

export async function atTime<T>(time: number, run: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => time;
  try {
    return await run();
  } finally {
    Date.now = real;
  }
}

export interface RigOptions extends FakeOptions {
  tree?: Record<string, string>;
  config?: string;
  dir?: string;
  persistent?: boolean;
  agentBehavior?: (call: number, agent: string) => Error | "hang" | undefined;
}

export interface Rig {
  dir: string;
  home: string;
  repo: string;
  dbPath: string;
  log: string[];
  fake: ReturnType<typeof makeFakePorts>;
  engine: QuestService;
  rt: ReturnType<QuestService["config"]["registerRepo"]>;
  settle: () => Promise<void>;
  boot: () => Rig;
  summary: () => unknown[];
  snapshot: () => { log: string[]; quests: unknown[] };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

function instrumentPorts(fake: ReturnType<typeof makeFakePorts>, log: string[], behavior: RigOptions["agentBehavior"]): void {
  const ports = fake.ports;
  const runAgent = fake.agent.runAgent.bind(fake.agent);
  let calls = 0;
  fake.agent.runAgent = async (a) => {
    calls += 1;
    log.push(`agent ${a.agent}: ${a.prompt}`);
    const planned = behavior?.(calls, a.agent);
    if (planned === "hang") {
      a.onSession?.(`sess-${String(calls)}`);
      return new Promise<never>(() => undefined);
    }
    try {
      if (planned !== undefined) throw planned;
      const out = await runAgent(a);
      log.push(`agent ${a.agent} -> ${out.text}`);
      return out;
    } catch (e) {
      log.push(`agent ${a.agent} threw ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
  };
  const abort = ports.runtime.abort.bind(ports.runtime);
  ports.runtime.abort = async (id) => {
    log.push(`abort ${id}`);
    await abort(id);
  };
  const shell = ports.shell.run.bind(ports.shell);
  ports.shell.run = async (...args) => {
    const out = await shell(...args);
    log.push(`shell ok=${String(out.ok)} ${out.summary}`);
    return out;
  };
  const script = ports.script.run.bind(ports.script);
  ports.script.run = async (a) => {
    const out = await script(a);
    log.push(`script ${basename(a.path)} exit=${String(out.exitCode)}`);
    return out;
  };
  const send = fake.channel.send.bind(fake.channel);
  fake.channel.send = async (e) => {
    log.push(`notify ${e.kind}: ${e.text}`);
    await send(e);
  };
}

function instrumentEngine(engine: QuestService, log: string[]): void {
  const { store, life } = engine;
  const projectStep = store.steps.project.bind(store.steps);
  store.steps.project = (questId, stepId, status, output) => {
    const { detail } = output;
    log.push(`step ${stepId} ${status}${detail === null ? "" : ` | ${detail}`}`);
    projectStep(questId, stepId, status, output);
  };
  const addEvent = store.events.add.bind(store.events);
  store.events.add = (e) => {
    const made = addEvent(e);
    const key = e.key === undefined ? "" : ` key=${e.key}`;
    log.push(`bus ${e.name}${key} ${made === undefined ? "deduped" : "new"} ${JSON.stringify(e.payload)}`);
    return made;
  };
  const event = life.event.bind(life);
  life.event = (questId, kind, detail) => {
    log.push(`timeline ${kind}: ${detail}`);
    event(questId, kind, detail);
  };
}

function questIds(engine: QuestService): string[] {
  return engine.store.quests.ids();
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

function scrub(text: string, ids: string[]): string {
  let out = text;
  ids.forEach((id, i) => {
    out = out.replaceAll(id, `<id${String(i + 1)}>`);
  });
  ids.forEach((id, i) => {
    out = out.replaceAll(id.slice(0, 8), `<id${String(i + 1)}:short>`);
  });
  return out
    .replace(/\b1\d{12}\b/g, "<ts>")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<iso>")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "<date>");
}

function walk(value: unknown, ids: string[]): unknown {
  if (typeof value === "string") return scrub(value, ids);
  if (typeof value === "number") return value >= 1e12 ? "<ts>" : value;
  if (Array.isArray(value)) return value.map((v) => walk(v, ids));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [scrub(k, ids), walk(v, ids)]));
  }
  return value;
}

export function normalize<T>(value: T, known: string[]): T {
  const ids = [...new Set([...known, ...(JSON.stringify(value).match(UUID) ?? [])])];
  return walk(value, ids) as T;
}

function describe(engine: QuestService, q: QuestRow): unknown {
  const v = engine.queries.view(q);
  return {
    pipeline: q.pipeline,
    stage: v.stage,
    status: v.status,
    lane: v.lane,
    needsHumanReason: v.needsHumanReason,
    pause: v.pause === null ? null : { reason: v.pause.reason, step: v.pause.step, detail: v.pause.detail },
    progress: v.progress,
    fixLoops: v.fixLoops,
    facts: v.facts,
  };
}

function build(o: RigOptions, dir: string, fake: ReturnType<typeof makeFakePorts>, log: string[]): Rig {
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  const dbPath = o.persistent === true ? join(dir, "arise.db") : ":memory:";
  mkdirSync(repo, { recursive: true });
  const engine = new QuestService({
    dbPath,
    ports: fake.ports,
    env: createEnv(process.env),
    runtimes: () => fake.runtimeRegistry,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    random: () => 0.5,
  });
  instrumentEngine(engine, log);
  const rt = engine.config.registerRepo(repo);
  const settle = async () => {
    engine.outbox.drain();
    await engine.worker.tick();
    await rt.dispatcher.idle();
    await engine.automation.cron.idle();
    await engine.automation.watches.idle();
    await engine.worker.idle();
    await sleep(40);
    await rt.dispatcher.idle();
  };
  const rig: Rig = {
    dir,
    home,
    repo,
    dbPath,
    log,
    fake,
    engine,
    rt,
    settle,
    boot: () => {
      log.push("restart");
      return build(o, dir, fake, log);
    },
    summary: () =>
      normalize(
        engine.store.quests
          .all()
          .reverse()
          .map((q) => describe(engine, q)),
        questIds(engine),
      ),
    snapshot: () => {
      return normalize({ log: [...log], quests: rig.summary() }, questIds(engine));
    },
  };
  return rig;
}

export function makeRig(o: RigOptions = {}): Rig {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "arise-char-"));
  const home = join(dir, "home");
  writeTree(home, { "agents/worker.yaml": WORKER_BOT, "config.yaml": o.config ?? "configVersion: 1\n", ...o.tree });
  const { tree: _tree, config: _config, dir: _dir, persistent: _persistent, agentBehavior: _behavior, ...fakeOptions } = o;
  const fake = makeFakePorts({ fallback: { worker: "worker done" }, ...fakeOptions });
  const log: string[] = [];
  instrumentPorts(fake, log, o.agentBehavior);
  return build(o, dir, fake, log);
}

export { sleep };
