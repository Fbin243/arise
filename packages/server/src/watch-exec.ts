import {
  type WatchInstance,
  type WatchOutcome,
  eventsOf,
  paramEnv,
  recordOf,
  renderString,
  resolveParams,
  runScript,
  scriptDirs,
} from "@arise/core";
import { deliver } from "./deliver.js";
import type { Engine } from "./engine.js";
import { startQuests } from "./quest-start.js";
import { type WatchDef, findWatcher } from "./watch-defs.js";

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function sessionText(def: WatchDef, inst: WatchInstance, text: string): string {
  const short = inst.id.slice(0, 8);
  return `[arise watch ${def.id} ${short}] ${text}\nStop this watch when it is no longer needed: arise watch rm ${short}`;
}

function toQuest(engine: Engine, def: WatchDef, inst: WatchInstance, text: string): string {
  const questId = inst.questId ?? "";
  const note = `[watch ${def.id}] ${text}`;
  engine.life.event(questId, "watch", note);
  engine.bus.emit("quest.steer", { quest: questId, text: note }, { key: `watch:${inst.id}:${Date.now()}`, source: `watch:${inst.id}` });
  return `queued to quest ${questId.slice(0, 8)}`;
}

async function toSession(engine: Engine, def: WatchDef, inst: WatchInstance, text: string): Promise<string> {
  const runtime = engine.ports.runtime;
  if (runtime.send === undefined) throw new Error("the runtime cannot send to sessions");
  const sessionId = inst.sessionId ?? "";
  await runtime.send(sessionId, sessionText(def, inst, text));
  return `sent to session ${sessionId}`;
}

async function attempt(label: string, run: () => Promise<string> | string): Promise<string> {
  try {
    return await run();
  } catch (e) {
    return `${label} failed: ${errorText(e)}`;
  }
}

export async function route(engine: Engine, def: WatchDef, inst: WatchInstance, text: string): Promise<string[]> {
  const bound = inst.questId !== null || inst.sessionId !== null;
  const targets = inst.deliver ?? (bound ? [] : def.deliver);
  const repoId = inst.questId === null ? undefined : (engine.store.quests.get(inst.questId)?.repo_id ?? undefined);
  const item = { area: "watch" as const, source: def.id, title: def.id, text, ...(repoId === undefined ? {} : { repoId }) };
  const out = targets.length === 0 ? [] : await deliver(engine, targets, item);
  if (inst.questId !== null) out.push(await attempt("quest delivery", () => toQuest(engine, def, inst, text)));
  if (inst.sessionId !== null) out.push(await attempt("session delivery", () => toSession(engine, def, inst, text)));
  return out;
}

function emitAll(engine: Engine, inst: WatchInstance, raw: unknown): { emitted: number; problems: string[] } {
  let emitted = 0;
  const problems: string[] = [];
  for (const ev of eventsOf(raw)) {
    try {
      const made = engine.bus.emit(ev.name, ev.payload, { source: `watch:${inst.id}`, ...(ev.key === undefined ? {} : { key: ev.key }) });
      if (made !== undefined) emitted++;
    } catch (e) {
      problems.push(errorText(e));
    }
  }
  return { emitted, problems };
}

function stateOf(value: Record<string, unknown>): Record<string, unknown> | null | undefined {
  if (!("state" in value)) return undefined;
  return value.state === null ? null : recordOf(value.state);
}

function cwdOf(engine: Engine, inst: WatchInstance): string {
  const repoId = inst.questId === null ? undefined : (engine.store.quests.get(inst.questId)?.repo_id ?? undefined);
  const repo = repoId === undefined ? undefined : engine.repos.get(repoId);
  return repo?.path ?? engine.home ?? process.cwd();
}

export function createWatchExecutor(engine: Engine): (inst: WatchInstance) => Promise<WatchOutcome> {
  return async (inst) => {
    const found = findWatcher(engine, inst.watcherId, inst.questId);
    if (found === undefined) throw new Error(`unknown watcher ${inst.watcherId}`);
    const def = found.def;
    const resolved = resolveParams(def, inst.params);
    if (!resolved.ok) throw new Error(resolved.error);
    const vars = { ...resolved.params, watch: inst.id, watcher: def.id };
    const out = await runScript(
      engine.ports.script,
      {
        run: def.run,
        args: def.args.map((a) => renderString(a, vars)),
        env: def.env,
        timeoutSec: def.timeoutSec,
      },
      {
        kind: "watch",
        dirs: scriptDirs(found.entry.path, engine.home),
        cwd: cwdOf(engine, inst),
        home: engine.home,
        key: (name) => process.env[name],
        extraEnv: {
          ...paramEnv(resolved.params),
          ARISE_WATCH_ID: inst.id,
          ARISE_WATCHER: def.id,
          ...(inst.questId === null ? {} : { ARISE_QUEST_ID: inst.questId }),
        },
      },
      {
        watcher: def.id,
        params: resolved.params,
        state: inst.state,
        now: new Date().toISOString(),
        instance: { id: inst.id, origin: inst.origin, questId: inst.questId, sessionId: inst.sessionId, expiresAt: inst.expiresAt },
      },
    );
    if (out.kind === "failed") throw new Error(out.detail);
    if (out.kind === "silent") return { detail: "silent", events: 0, state: undefined, done: false, silent: true };
    if (out.kind === "text") {
      const sent = await route(engine, def, inst, out.text);
      return { detail: sent.join("\n"), events: 0, state: undefined, done: false, silent: false };
    }
    const value = out.value;
    const { emitted, problems } = emitAll(engine, inst, value.events);
    const text = typeof value.notify === "string" ? value.notify.trim() : "";
    const sent = text === "" ? [] : await route(engine, def, inst, text);
    const rejected = problems.length === 0 ? [] : [`events rejected: ${problems.join("; ")}`];
    const starts = await startQuests(engine, `watch:${inst.id}`, value.start);
    const state = stateOf(value);
    const silent = emitted === 0 && text === "" && starts.lines.length === 0;
    return {
      detail: [silent ? "silent" : `events ${String(emitted)}`, ...starts.lines, ...sent, ...rejected].join("\n"),
      events: emitted,
      state,
      done: value.done === true,
      silent,
    };
  };
}
