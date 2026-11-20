import { rmSync, writeFileSync } from "node:fs";
import type { ControlAction, ClientLogger, AriseClient as Host, ClientControl as HostControl, SayKind } from "@arise/sdk/plugin";
import type { ProviderAuthPort as AccountsHost, NotifyEvent } from "@arise/sdk/ports";
import { formatWorktreeList } from "@arise/builtins";
import type { ActivityHub } from "./activity.js";
import type { ChangeBroadcaster } from "./cdc.js";
import type { Engine, RepoRuntime } from "./engine.js";

function money(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

export function resolveQuestId(engine: Engine, prefix: string): string {
  const hits = engine.store.quests.all().filter((q) => q.id.startsWith(prefix));
  const [only] = hits;
  if (only === undefined) throw new Error(`unknown quest ${prefix}`);
  if (hits.length > 1) throw new Error(`ambiguous quest id ${prefix}`);
  return only.id;
}

export function showQuest(engine: Engine, id: string): string {
  const detail = engine.detail(id);
  if (detail === null) return `unknown quest ${id}`;
  const lines = detail.events.slice(-12).map((e) => `${e.kind}: ${e.detail.replace(/[*`#]/g, "").replace(/\s+/g, " ").trim()}`);
  const head = `[${id.slice(0, 8)}] ${detail.title}\n${detail.status} | ${detail.lane} | ${money(detail.costUsd)}`;
  return [head, ...lines].join("\n");
}

function targetRepo(engine: Engine, opts: { repo?: string; pipeline?: string }): RepoRuntime | undefined {
  if (opts.repo === undefined) return engine.resolveRepo(undefined, opts.pipeline);
  const repos = [...engine.repos.values()];
  const named = repos.find((r) => r.name === opts.repo || r.path === opts.repo);
  if (named !== undefined) return named;
  const known = repos.length === 0 ? "none" : repos.map((r) => r.name).join(", ");
  throw new Error(`unknown repo: ${opts.repo}. Known: ${known}`);
}

export function createControl(engine: Engine, stopFile: string, activity: ActivityHub): HostControl {
  const act = async (action: ControlAction, prefix: string): Promise<string> => {
    const id = resolveQuestId(engine, prefix);
    switch (action) {
      case "approve":
        await engine.approve(id);
        return `approved ${id.slice(0, 8)}`;
      case "reject":
        await engine.reject(id);
        return `rejected ${id.slice(0, 8)}`;
      case "stop":
        await engine.stop(id);
        return `stopped ${id.slice(0, 8)}`;
      case "retry":
        engine.reArise(id);
        return `re-arise ${id.slice(0, 8)}`;
      case "accept":
        await engine.accept(id);
        return `accepted recommendations ${id.slice(0, 8)}`;
    }
  };

  const say = async (kind: SayKind, prefix: string, text: string): Promise<string> => {
    const id = resolveQuestId(engine, prefix);
    switch (kind) {
      case "answer":
        await engine.answer(id, text);
        break;
      case "feedback":
        await engine.feedback(id, text);
        break;
      case "steer":
        await engine.steer(id, text);
        break;
      case "reply":
        await engine.reply(id, text);
        break;
    }
    return `sent to ${id.slice(0, 8)}`;
  };

  return {
    async quest(prompt, opts) {
      const target = targetRepo(engine, opts);
      const id = await engine.quest(target?.id ?? null, prompt, {
        ...(opts.pipeline === undefined ? {} : { pipeline: opts.pipeline }),
        ...(opts.facts === undefined ? {} : { facts: opts.facts }),
        ...(opts.labels === undefined ? {} : { labels: opts.labels }),
        ...(opts.parent === undefined ? {} : { parent: opts.parent }),
      });
      return `quest ${id.slice(0, 8)} accepted`;
    },
    status() {
      const rows = engine.list();
      if (rows.length === 0) return Promise.resolve("no quests");
      const lines = rows.map((r) => `[${r.id.slice(0, 8)}] ${r.status} ${money(r.costUsd)} ${r.title}`);
      return Promise.resolve(lines.join("\n"));
    },
    show(prefix) {
      return Promise.resolve(showQuest(engine, resolveQuestId(engine, prefix)));
    },
    logs(prefix) {
      const id = resolveQuestId(engine, prefix);
      const lines = activity
        .recent(id, 200)
        .map((l) => `${new Date(l.ts).toISOString()} ${l.agent} ${l.kind === "tool" ? ">" : "-"} ${l.text}`);
      return Promise.resolve(lines.length === 0 ? "no activity recorded" : lines.join("\n"));
    },
    repos() {
      const rows = [...engine.repos.values()].map((r) => `${r.name} ${r.path}`);
      return Promise.resolve(rows.length === 0 ? "no repos" : rows.join("\n"));
    },
    act,
    say,
    async workdirs(prefix) {
      return formatWorktreeList(await engine.worktrees(resolveQuestId(engine, prefix)));
    },
    async switchWorkdir(prefix, target, confirm) {
      const id = resolveQuestId(engine, prefix);
      const plan = await engine.switchWorktree(id, target, confirm);
      switch (plan.kind) {
        case "switch":
          return { text: `switched ${id.slice(0, 8)} to ${plan.dir} (${plan.branch})`, needsConfirm: false };
        case "confirm":
          return { text: `confirmation needed:\n${plan.reasons.map((r) => `- ${r}`).join("\n")}`, needsConfirm: true };
        case "refuse":
          return { text: `refused: ${plan.reason}`, needsConfirm: false };
      }
    },
    stopAll() {
      writeFileSync(stopFile, String(Date.now()));
      return Promise.resolve("global stop engaged");
    },
    resume() {
      rmSync(stopFile, { force: true });
      return Promise.resolve("global stop cleared");
    },
  };
}

function questIdsOf(engine: Engine, changes: { entity: string; entity_id: string }[]): string[] {
  const ids = new Set<string>();
  for (const c of changes) {
    if (c.entity === "quests") ids.add(c.entity_id);
    else if (c.entity === "quest_events") {
      const questId = engine.store.questEvents.questIdOf(c.entity_id);
      if (questId !== undefined) ids.add(questId);
    }
  }
  return [...ids];
}

export interface HostBus {
  publicUrl: string | undefined;
  urlListeners: ((url: string) => void)[];
  repoListeners: ((repo: { id: string; path: string; name: string }) => void)[];
}

export function createHostBus(): HostBus {
  return { publicUrl: undefined, urlListeners: [], repoListeners: [] };
}

function listen<T>(list: ((v: T) => void)[], fn: (v: T) => void): () => void {
  list.push(fn);
  return () => {
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
}

export function createHost(opts: {
  engine: Engine;
  accounts: AccountsHost;
  cdc: ChangeBroadcaster;
  activity: ActivityHub;
  stopFile: string;
  locale: string;
  log: ClientLogger;
  notifier: (e: NotifyEvent) => Promise<void>;
  bus: HostBus;
}): Host {
  return {
    ...createControl(opts.engine, opts.stopFile, opts.activity),
    locale: opts.locale,
    providers: opts.accounts,
    log: opts.log,
    env: (name) => process.env[name],
    timeline: (id) => showQuest(opts.engine, id),
    working: (id) => opts.engine.store.quests.get(id)?.activity === "active",
    workingQuests: () =>
      opts.engine.store.quests
        .all()
        .filter((q) => q.activity === "active" && q.terminated === 0)
        .map((q) => q.id),
    activity: (id, limit) => opts.activity.recent(id, limit),
    onActivity: (listener) => opts.activity.subscribe(listener),
    onQuestChange: (listener) =>
      opts.cdc.subscribe((changes) => {
        const ids = questIdsOf(opts.engine, changes);
        if (ids.length > 0) listener(ids);
      }),
    repoList: () => [...opts.engine.repos.values()].map((r) => ({ id: r.id, path: r.path, name: r.name })),
    questList: () =>
      opts.engine.store.quests.all().map((q) => ({
        id: q.id,
        repoId: q.repo_id,
        completed: q.completed > 0,
        terminated: q.terminated > 0,
        updatedAt: q.updated_at,
        facts: opts.engine.store.facts.all(q.id),
      })),
    emit: (name, payload, o) =>
      opts.engine.bus.emit(name, payload, { source: "integration", ...(o?.key === undefined ? {} : { key: o.key }) }) !== undefined,
    onEvent: (name, listener) => opts.engine.bus.on(name, listener),
    notify: (e) => opts.notifier(e),
    questEvent: (questId, kind, detail) => opts.engine.life.event(questId, kind, detail),
    onRepoAdded: (fn) => listen(opts.bus.repoListeners, fn),
    publicUrl: () => opts.bus.publicUrl,
    onPublicUrl: (fn) => listen(opts.bus.urlListeners, fn),
  };
}
