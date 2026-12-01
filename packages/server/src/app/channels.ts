import { type ChannelEntry, consumeChannel } from "@arise/core";
import { type Channel, type Signal, questOf } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";
import { type DeliverItem, writeLocal } from "../infra/deliver.js";
import type { QuestService } from "./quest-service.js";
import { channelBroadcast, notifierEntries, runNotifier } from "./notifier-scripts.js";

export interface ChannelConsume {
  abort: AbortController;
  ids: Set<string>;
  pending?: Set<Promise<void>>;
}

export function localChannel(home: string | null): Channel {
  return {
    id: "local",
    send: (message) => {
      if (home === null) return Promise.reject(new Error("local delivery needs an arise home"));
      writeLocal(home, itemOf(message));
      return Promise.resolve();
    },
  };
}

function itemOf(message: NotifyEvent): DeliverItem {
  const [area, ...rest] = message.questId.split(":");
  const source = rest.join(":");
  if (area === "cron" || area === "hooks" || area === "watch") {
    return { area, source: source === "" ? message.questId : source, title: message.title ?? source, text: message.text };
  }
  return { area: "hooks", source: message.questId, title: message.title ?? message.questId, text: message.text };
}

export function routeChannelSignal(engine: QuestService, channelId: string, signal: Signal): Promise<void> {
  const questId = questOf(signal);
  const at = Date.now();
  if (questId === undefined || questId === "") {
    engine.automation.channelReceive.set(channelId, { at, ok: false, detail: "signal missing quest" });
    return Promise.resolve();
  }
  if (engine.store.quests.get(questId) === undefined) {
    engine.automation.channelReceive.set(channelId, { at, ok: false, detail: `unknown quest ${questId}` });
    return Promise.resolve();
  }
  return engine.commands.signal(questId, signal);
}

function liveChannels(engine: QuestService): ChannelEntry[] {
  const live: ChannelEntry[] = [{ channel: localChannel(engine.home) }];
  for (const channel of engine.extraChannels) live.push({ channel, broadcast: true });
  for (const found of notifierEntries(engine)) {
    if (!found.entry.enabled) continue;
    const id = found.entry.id;
    const send =
      (target: string): Channel["send"] =>
      async (message) => {
        const repoId = engine.store.quests.get(message.questId)?.repo_id ?? undefined;
        const err = await runNotifier(engine, target, message, repoId);
        if (err !== null) throw new Error(err);
      };
    live.push({ channel: { id, send: send(id) }, broadcast: channelBroadcast(engine, id) });
    for (const alias of found.aliases) live.push({ channel: { id: alias, send: send(alias) } });
  }
  for (const channel of engine.modules?.channels() ?? []) live.push({ channel, broadcast: true });
  return live;
}

export interface ChannelTarget {
  id: string;
  kind: "local" | "extra" | "integration";
  owner: string | null;
  running: boolean;
  receives: boolean;
  broadcast: boolean;
}

export function channelTargets(engine: QuestService): ChannelTarget[] {
  const targets: ChannelTarget[] = [{ id: "local", kind: "local", owner: null, running: true, receives: false, broadcast: false }];
  for (const channel of engine.extraChannels) {
    targets.push({ id: channel.id, kind: "extra", owner: null, running: true, receives: channel.receive !== undefined, broadcast: true });
  }
  const owners = engine.modules?.channelOwners() ?? new Map<string, { owner: string; running: boolean }>();
  for (const channel of engine.modules?.channels() ?? []) {
    const found = owners.get(channel.id);
    targets.push({
      id: channel.id,
      kind: "integration",
      owner: found?.owner ?? null,
      running: found?.running ?? false,
      receives: channel.receive !== undefined,
      broadcast: true,
    });
  }
  return targets;
}

export function rebuildChannels(engine: QuestService, session: ChannelConsume): void {
  session.abort.abort();
  session.abort = new AbortController();
  session.ids.clear();
  const abort = session.abort.signal;
  const live = liveChannels(engine);
  engine.channels.replace(live);
  for (const { channel: ch } of live) {
    if (ch.receive === undefined || session.ids.has(ch.id)) continue;
    session.ids.add(ch.id);
    const run = consumeChannel(ch, (signal) => routeChannelSignal(engine, ch.id, signal), abort).catch((error: unknown) => {
      if (abort.aborted) return;
      engine.automation.channelReceive.set(ch.id, {
        at: Date.now(),
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    });
    session.pending?.add(run);
    void run.finally(() => session.pending?.delete(run));
  }
}
