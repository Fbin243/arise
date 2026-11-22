import { type Broadcast, type Entry, type Notifier, type Registry, runScript, scriptDirs } from "@arise/core";
import { aliasesOf } from "../packs/registry.js";
import type { NotifyEvent } from "@arise/sdk/ports";
import type { QuestService } from "./quest-service.js";

export interface NotifierEntry {
  entry: Entry<Notifier>;
  repoId: string | null;
  repoName: string | null;
  aliases: string[];
}

function aliasNames(registry: Registry<Notifier>, id: string): string[] {
  return [...aliasesOf(registry)].filter(([, full]) => full === id).map(([short]) => short);
}

export function notifierEntries(engine: QuestService): NotifierEntry[] {
  const base = engine.config.baseRegistries.channels;
  const out: NotifierEntry[] = [...base.values()].map((entry) => ({
    entry,
    repoId: null,
    repoName: null,
    aliases: aliasNames(base, entry.id),
  }));
  for (const rt of engine.config.repos.values()) {
    const own = rt.pipeline.registries.channels;
    for (const entry of own.values()) {
      if (entry.source === "project") out.push({ entry, repoId: rt.id, repoName: rt.name, aliases: aliasNames(own, entry.id) });
    }
  }
  return out;
}

function findNotifier(engine: QuestService, id: string, repoId: string | undefined): NotifierEntry | undefined {
  const all = notifierEntries(engine);
  const own = repoId === undefined ? undefined : engine.config.repos.get(repoId);
  const registry = own?.pipeline.registries.channels ?? engine.config.baseRegistries.channels;
  const canonical = registry.get(id);
  if (canonical === undefined) return undefined;
  const matches = (entry: NotifierEntry) => entry.entry.id === canonical.id && entry.entry.path === canonical.path;
  return all.find((n) => matches(n) && n.repoId === (repoId ?? null)) ?? all.find((n) => matches(n) && n.repoId === null);
}

export function isNotifierDisabled(engine: QuestService, id: string, repoId: string | undefined): boolean {
  return findNotifier(engine, id, repoId)?.entry.enabled === false;
}

function payloadOf(engine: QuestService, e: NotifyEvent): Record<string, unknown> {
  const q = engine.store.quests.get(e.questId);
  const repo = q === undefined || q.repo_id === null ? undefined : engine.store.repos.get(q.repo_id);
  return {
    event: {
      kind: e.kind,
      text: e.text,
      title: e.title ?? null,
      actions: e.actions ?? [],
      questId: e.questId,
      quest: q === undefined ? null : { title: q.title, branch: q.ref, ref: q.ref, repo: repo?.name ?? null },
    },
  };
}

async function runEntry(engine: QuestService, found: NotifierEntry, event: NotifyEvent): Promise<string | null> {
  const { entry } = found;
  const id = entry.id;
  if (!entry.enabled) return `notifier ${id} is disabled`;
  const repo = found.repoId === null ? undefined : engine.config.repos.get(found.repoId);
  const out = await runScript(
    engine.ports.script,
    entry.value,
    {
      kind: "notify",
      dirs: scriptDirs(entry.path, engine.home),
      cwd: repo?.path ?? engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => engine.env(name),
    },
    payloadOf(engine, event),
  );
  const failed = out.kind === "failed" ? out.detail : null;
  engine.automation.notifierResults.set(id, { at: Date.now(), ok: failed === null, detail: failed ?? "delivered" });
  return failed;
}

export async function runNotifier(engine: QuestService, id: string, event: NotifyEvent, repoId?: string): Promise<string | null> {
  const found = findNotifier(engine, id, repoId);
  return found === undefined ? `unknown notifier ${id}` : await runEntry(engine, found, event);
}

const LEGACY_KINDS: Record<string, string> = { "quest.completed": "cleared", "quest.blocked": "penalty_zone" };

export function acceptsKind(events: readonly string[], kind: string): boolean {
  return events.length === 0 || events.includes(kind) || events.includes(LEGACY_KINDS[kind] ?? "");
}

export function scriptBroadcast(engine: QuestService, found: NotifierEntry): Broadcast {
  return (e) => {
    const repoId = engine.store.quests.get(e.questId)?.repo_id;
    const scoped = found.repoId === null || found.repoId === repoId;
    return found.entry.enabled && scoped && acceptsKind(found.entry.value.events, e.kind);
  };
}

export function channelBroadcast(engine: QuestService, id: string): Broadcast {
  return (event) => {
    const repoId = engine.store.quests.get(event.questId)?.repo_id ?? undefined;
    const active = findNotifier(engine, id, repoId);
    return active !== undefined && scriptBroadcast(engine, active)(event);
  };
}
