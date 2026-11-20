import { type ChannelEntry, consumeChannel } from "@arise/core";
import { type Channel, type Signal, questOf } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";
import { type DeliverItem, writeLocal } from "./deliver.js";
import type { Engine } from "./engine.js";
import { notifierEntries, runNotifier, scriptBroadcast } from "./notifier-scripts.js";

export interface ChannelConsume {
  abort: AbortController;
  ids: Set<string>;
}

export function localChannel(engine: Engine): Channel {
  return {
    id: "local",
    send: (message) => {
      if (engine.home === null) return Promise.reject(new Error("local delivery needs an arise home"));
      writeLocal(engine.home, itemOf(message));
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

export function routeChannelSignal(engine: Engine, channelId: string, signal: Signal): Promise<void> {
  const questId = questOf(signal);
  const at = Date.now();
  if (questId === undefined || questId === "") {
    engine.channelReceive.set(channelId, { at, ok: false, detail: "signal missing quest" });
    return Promise.resolve();
  }
  if (engine.store.quests.get(questId) === undefined) {
    engine.channelReceive.set(channelId, { at, ok: false, detail: `unknown quest ${questId}` });
    return Promise.resolve();
  }
  return engine.signal(questId, signal);
}

function extraChannels(engine: Engine) {
  if (engine.o?.channels !== undefined) return engine.o.channels;
  const stub = engine as Engine & { options?: { channels?: NonNullable<Engine["o"]["channels"]> } };
  return stub.options?.channels ?? [];
}

function liveChannels(engine: Engine): ChannelEntry[] {
  const live: ChannelEntry[] = [{ channel: localChannel(engine) }];
  for (const channel of extraChannels(engine)) live.push({ channel, broadcast: true });
  for (const found of notifierEntries(engine)) {
    if (!found.entry.enabled) continue;
    const id = found.entry.id;
    live.push({
      channel: {
        id,
        send: async (message) => {
          const err = await runNotifier(engine, id, message, found.repoId ?? undefined);
          if (err !== null) throw new Error(err);
        },
      },
      broadcast: scriptBroadcast(engine, found),
    });
  }
  for (const channel of engine.modules?.channels() ?? []) live.push({ channel, broadcast: true });
  return live;
}

export function rebuildChannels(engine: Engine, session: ChannelConsume): void {
  session.abort.abort();
  session.abort = new AbortController();
  session.ids.clear();
  const abort = session.abort.signal;
  const live = liveChannels(engine);
  engine.channels.replace(live);
  for (const { channel: ch } of live) {
    if (ch.receive === undefined || session.ids.has(ch.id)) continue;
    session.ids.add(ch.id);
    void consumeChannel(ch, (signal) => routeChannelSignal(engine, ch.id, signal), abort).catch((error: unknown) => {
      if (abort.aborted) return;
      engine.channelReceive.set(ch.id, {
        at: Date.now(),
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    });
  }
}
