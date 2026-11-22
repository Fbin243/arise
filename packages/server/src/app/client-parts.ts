import type { ClientParts, ClientQuest, ClientRepo } from "@arise/sdk/plugin";
import type { ActivityHub } from "../infra/activity.js";
import type { ChangeBroadcaster } from "../infra/cdc.js";
import type { QuestService, RepoRuntime } from "./quest-service.js";

export interface PublicUrl {
  current: string | undefined;
  listeners: Set<(url: string) => void>;
}

export function createPublicUrl(): PublicUrl {
  return { current: undefined, listeners: new Set() };
}

export function announceUrl(state: PublicUrl, url: string): void {
  state.current = url;
  for (const fn of [...state.listeners]) fn(url);
}

export interface ClientPartsDeps {
  app: QuestService;
  activity: ActivityHub;
  cdc: ChangeBroadcaster;
  url: PublicUrl;
}

function repoOf(rt: RepoRuntime): ClientRepo {
  return { id: rt.id, path: rt.path, name: rt.name };
}

function questOf(app: QuestService, id: string): ClientQuest | undefined {
  const q = app.store.quests.get(id);
  if (q === undefined) return undefined;
  const view = app.queries.view(q);
  return {
    id: q.id,
    repoId: q.repo_id,
    title: q.title,
    status: view.status,
    working: q.activity === "active" && q.terminated === 0,
    completed: q.completed > 0,
    terminated: q.terminated > 0,
    updatedAt: q.updated_at,
    facts: view.facts,
  };
}

export function createClientParts(d: ClientPartsDeps): ClientParts {
  const { app } = d;
  return {
    control: {
      async create(prompt, opts) {
        const target = opts.repo === undefined ? app.config.resolveRepo(undefined, opts.pipeline) : app.config.repoByRef(opts.repo);
        return await app.commands.start(target?.id ?? null, prompt, {
          ...(opts.pipeline === undefined ? {} : { pipeline: opts.pipeline }),
          ...(opts.facts === undefined ? {} : { facts: opts.facts }),
          ...(opts.labels === undefined ? {} : { labels: opts.labels }),
          ...(opts.parent === undefined ? {} : { parent: opts.parent }),
        });
      },
      decide: (questId, choice, note) => app.commands.decide(questId, choice, note),
      message: (questId, text) => app.commands.message(questId, text),
      stop: (questId, reason) => app.commands.stop(questId, reason),
      restart: (questId) => {
        app.commands.restart(questId);
        return Promise.resolve();
      },
    },
    reader: {
      list: () => Promise.resolve(app.store.quests.all().flatMap((q) => questOf(app, q.id) ?? [])),
      get: (questId) => Promise.resolve(questOf(app, questId)),
      logs: (questId, limit) => Promise.resolve(d.activity.recent(questId, limit)),
      repos: () => Promise.resolve([...app.config.repos.values()].map(repoOf)),
    },
    events: {
      emit: (name, payload, o) =>
        app.bus.emit(name, payload, { source: "integration", ...(o?.key === undefined ? {} : { key: o.key }) }) !== undefined,
      onEvent: (name, listener) => app.bus.on(name, listener),
      notify: (e) => app.channels.deliver(e.deliver ?? [], e),
      annotate: (questId, kind, detail) => app.life.event(questId, kind, detail),
    },
    feed: {
      onQuestChange: (listener) =>
        d.cdc.subscribe((changes) => {
          const ids = [...new Set(changes.flatMap((c) => (c.questId === null ? [] : [c.questId])))];
          if (ids.length > 0) listener(ids);
        }),
      onActivity: (listener) => d.activity.subscribe(listener),
      onRepoAdded: (listener) =>
        app.onRepoAdded((path) => {
          const rt = app.config.repoByPath(path);
          if (rt !== undefined) listener(repoOf(rt));
        }),
      onPublicUrl: (listener) => {
        d.url.listeners.add(listener);
        return () => d.url.listeners.delete(listener);
      },
      publicUrl: () => d.url.current,
    },
  };
}
