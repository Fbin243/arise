import { type Entry, type Notifier, runScript, scriptDirs } from "@arise/core";
import type { NotifierPort, NotifyEvent } from "@arise/sdk/ports";
import type { Engine } from "./engine.js";

export interface NotifierEntry {
  entry: Entry<Notifier>;
  repoId: string | null;
  repoName: string | null;
}

export function notifierEntries(engine: Engine): NotifierEntry[] {
  const out: NotifierEntry[] = [...engine.baseRegistries.channels.values()].map((entry) => ({ entry, repoId: null, repoName: null }));
  for (const rt of engine.repos.values()) {
    for (const entry of rt.pipeline.registries.channels.values()) {
      if (entry.source === "project") out.push({ entry, repoId: rt.id, repoName: rt.name });
    }
  }
  return out;
}

function findNotifier(engine: Engine, id: string, repoId: string | undefined): NotifierEntry | undefined {
  const all = notifierEntries(engine);
  return all.find((n) => n.entry.id === id && n.repoId === (repoId ?? null)) ?? all.find((n) => n.entry.id === id);
}

export function isNotifierDisabled(engine: Engine, id: string, repoId: string | undefined): boolean {
  return findNotifier(engine, id, repoId)?.entry.enabled === false;
}

function payloadOf(engine: Engine, e: NotifyEvent): Record<string, unknown> {
  const q = engine.store.quests.get(e.questId);
  const repo = q === undefined || q.repo_id === null ? undefined : engine.store.repos.get(q.repo_id);
  return {
    event: {
      kind: e.kind,
      text: e.text,
      title: e.title ?? null,
      actions: e.actions ?? [],
      questId: e.questId,
      quest: q === undefined ? null : { title: q.title, branch: q.branch, repo: repo?.name ?? null },
    },
  };
}

async function runEntry(engine: Engine, found: NotifierEntry, event: NotifyEvent): Promise<string | null> {
  const { entry } = found;
  const id = entry.id;
  if (!entry.enabled) return `notifier ${id} is disabled`;
  const repo = found.repoId === null ? undefined : engine.repos.get(found.repoId);
  const out = await runScript(
    engine.ports.script,
    entry.value,
    {
      kind: "notify",
      dirs: scriptDirs(entry.path, engine.home),
      cwd: repo?.path ?? engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => process.env[name],
    },
    payloadOf(engine, event),
  );
  const failed = out.kind === "failed" ? out.detail : null;
  engine.notifierResults.set(id, { at: Date.now(), ok: failed === null, detail: failed ?? "delivered" });
  return failed;
}

export async function runNotifier(engine: Engine, id: string, event: NotifyEvent, repoId?: string): Promise<string | null> {
  const found = findNotifier(engine, id, repoId);
  return found === undefined ? `unknown notifier ${id}` : runEntry(engine, found, event);
}

export function createScriptNotifier(engine: () => Engine | undefined): NotifierPort {
  return {
    async notify(e) {
      const eng = engine();
      if (eng === undefined) return;
      const repoId = eng.store.quests.get(e.questId)?.repo_id;
      const targets = notifierEntries(eng).filter(
        (n) =>
          n.entry.enabled &&
          (e.deliver === undefined || e.deliver.includes(n.entry.id)) &&
          (n.repoId === null || n.repoId === repoId) &&
          (n.entry.value.events.length === 0 || n.entry.value.events.includes(e.kind)),
      );
      await Promise.allSettled(targets.map((n) => runEntry(eng, n, e)));
    },
  };
}
