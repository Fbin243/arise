import {
  STEP_WATCH,
  type WatchInstance,
  type WatchOutcome,
  eventsOf,
  paramEnv,
  recordOf,
  renderString,
  repoScope,
  resolveParams,
  runScript,
  runWatcher,
  scriptDirs,
  sendToSession,
} from "@arise/core";
import { deliver } from "../infra/deliver.js";
import type { QuestService } from "./quest-service.js";
import { startQuests } from "./quest-start.js";
import { type WatchDef, findWatcher } from "./watch-defs.js";

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function sessionText(def: WatchDef, inst: WatchInstance, text: string): string {
  const short = inst.id.slice(0, 8);
  return `[arise watch ${def.id} ${short}] ${text}\nStop this watch when it is no longer needed: arise watch rm ${short}`;
}

function toQuest(engine: QuestService, def: WatchDef, inst: WatchInstance, text: string): string {
  const questId = inst.questId ?? "";
  const note = `[watch ${def.id}] ${text}`;
  engine.life.event(questId, "watch", note);
  engine.bus.emit("quest.steer", { quest: questId, text: note }, { key: `watch:${inst.id}:${Date.now()}`, source: `watch:${inst.id}` });
  return `queued to quest ${questId.slice(0, 8)}`;
}

async function toSession(engine: QuestService, def: WatchDef, inst: WatchInstance, text: string): Promise<string> {
  const sessionId = inst.sessionId ?? "";
  await sendToSession(engine.runtimeScope, sessionId, sessionText(def, inst, text));
  return `sent to session ${sessionId}`;
}

async function attempt(label: string, run: () => Promise<string> | string): Promise<string> {
  try {
    return await run();
  } catch (e) {
    return `${label} failed: ${errorText(e)}`;
  }
}

export async function route(engine: QuestService, def: WatchDef, inst: WatchInstance, text: string): Promise<string[]> {
  const bound = inst.questId !== null || inst.sessionId !== null;
  const targets = inst.deliver ?? (bound ? [] : def.deliver);
  const repoId = inst.questId === null ? undefined : (engine.store.quests.get(inst.questId)?.repo_id ?? undefined);
  const item = { area: "watch" as const, source: def.id, title: def.id, text, ...(repoId === undefined ? {} : { repoId }) };
  const out = targets.length === 0 ? [] : await deliver(engine, targets, item);
  if (inst.questId !== null) out.push(await attempt("quest delivery", () => toQuest(engine, def, inst, text)));
  if (inst.sessionId !== null) out.push(await attempt("session delivery", () => toSession(engine, def, inst, text)));
  return out;
}

function emitAll(engine: QuestService, inst: WatchInstance, raw: unknown): { emitted: number; problems: string[] } {
  let emitted = 0;
  const problems: string[] = [];
  for (const ev of eventsOf(raw)) {
    try {
      const made = engine.bus.emit(ev.name, ev.payload, {
        source: `watch:${inst.id}`,
        ...repoScope(inst.questId === null ? undefined : engine.store.quests.get(inst.questId)?.repo_id),
        ...(ev.key === undefined ? {} : { key: ev.key }),
      });
      if (made !== undefined) emitted++;
    } catch (e) {
      problems.push(errorText(e));
    }
  }
  return { emitted, problems };
}

function stateOf(value: Record<string, unknown>): Record<string, unknown> | null | undefined {
  if (!("state" in value)) return undefined;
  return value["state"] === null ? null : recordOf(value["state"]);
}

function cwdOf(engine: QuestService, inst: WatchInstance): string {
  const repoId = inst.questId === null ? undefined : (engine.store.quests.get(inst.questId)?.repo_id ?? undefined);
  const repo = repoId === undefined ? undefined : engine.config.repos.get(repoId);
  return repo?.path ?? engine.home ?? process.cwd();
}

async function advanceStep(engine: QuestService, inst: WatchInstance): Promise<WatchOutcome> {
  const questId = inst.questId;
  if (questId === null) return { detail: "no quest", events: 0, state: undefined, done: true, silent: true };
  const rt = engine.config.runtimeFor(engine.store.quests.get(questId));
  if (rt !== undefined) await rt.dispatcher.advance(questId);
  return { detail: "step re-run", events: 0, state: undefined, done: false, silent: false };
}

function scriptCall(engine: QuestService, inst: WatchInstance, found: { def: WatchDef; path: string; params: Record<string, string> }) {
  const { def, params } = found;
  const foundPath = found.path;
  const vars = { ...params, watch: inst.id, watcher: def.id };
  return {
    fields: { run: def.run, args: def.args.map((a) => renderString(a, vars)), env: def.env, timeoutSec: def.timeoutSec },
    env: {
      kind: "watch" as const,
      dirs: scriptDirs(foundPath, engine.home),
      cwd: cwdOf(engine, inst),
      home: engine.home,
      key: (name: string) => engine.env(name),
      extraEnv: {
        ...paramEnv(params),
        ARISE_WATCH_ID: inst.id,
        ARISE_WATCHER: def.id,
        ...(inst.questId === null ? {} : { ARISE_QUEST_ID: inst.questId }),
      },
    },
    input: {
      watcher: def.id,
      params,
      state: inst.state,
      now: new Date().toISOString(),
      instance: { id: inst.id, origin: inst.origin, questId: inst.questId, sessionId: inst.sessionId, expiresAt: inst.expiresAt },
    },
  };
}

async function fromValue(engine: QuestService, def: WatchDef, inst: WatchInstance, value: Record<string, unknown>): Promise<WatchOutcome> {
  const { emitted, problems } = emitAll(engine, inst, value["events"]);
  const text = typeof value["notify"] === "string" ? value["notify"].trim() : "";
  const sent = text === "" ? [] : await route(engine, def, inst, text);
  const rejected = problems.length === 0 ? [] : [`events rejected: ${problems.join("; ")}`];
  const starts = await startQuests(engine, `watch:${inst.id}`, value["start"]);
  const silent = emitted === 0 && text === "" && starts.lines.length === 0;
  return {
    detail: [silent ? "silent" : `events ${String(emitted)}`, ...starts.lines, ...sent, ...rejected].join("\n"),
    events: emitted,
    state: stateOf(value),
    done: value["done"] === true,
    silent,
  };
}

async function runModuleWatcher(engine: QuestService, inst: WatchInstance): Promise<WatchOutcome> {
  const questId = inst.questId;
  const q = questId === null ? undefined : engine.store.quests.get(questId);
  const repoPath = q?.repo_id === null || q === undefined ? undefined : engine.store.repos.get(q.repo_id)?.path;
  const run = await runWatcher(
    {
      actions: engine.config.runtimeFor(q)?.pipeline.actions ?? engine.config.baseActions,
      store: engine.store,
      bus: engine.bus,
      ports: engine.ports,
      env: (name) => engine.env(name),
    },
    inst.watcherId,
    inst.params,
    {
      source: `watch:${inst.id}`,
      state: inst.state,
      ...(questId === null ? {} : { questId }),
      ...(repoPath === undefined ? {} : { repoPath }),
    },
  );
  return {
    detail: run.emitted === 0 ? "silent" : `events ${String(run.emitted)}`,
    events: run.emitted,
    state: run.state,
    done: false,
    silent: run.emitted === 0,
  };
}

async function runInstance(engine: QuestService, inst: WatchInstance): Promise<WatchOutcome> {
  if (inst.watcherId === STEP_WATCH) return advanceStep(engine, inst);
  const found = findWatcher(engine, inst.watcherId, inst.questId);
  if (found === undefined) return runModuleWatcher(engine, inst);
  const resolved = resolveParams(found.def, inst.params);
  if (!resolved.ok) throw new Error(resolved.error);
  const call = scriptCall(engine, inst, { def: found.def, path: found.entry.path, params: resolved.params });
  const out = await runScript(engine.ports.script, call.fields, call.env, call.input);
  if (out.kind === "failed") throw new Error(out.detail);
  if (out.kind === "silent") return { detail: "silent", events: 0, state: undefined, done: false, silent: true };
  if (out.kind === "text") {
    const sent = await route(engine, found.def, inst, out.text);
    return { detail: sent.join("\n"), events: 0, state: undefined, done: false, silent: false };
  }
  return fromValue(engine, found.def, inst, out.value);
}

export function createWatchExecutor(engine: QuestService): (inst: WatchInstance) => Promise<WatchOutcome> {
  return (inst) => runInstance(engine, inst);
}
