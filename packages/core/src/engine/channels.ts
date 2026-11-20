import type { Channel, Signal } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";

export type Broadcast = (message: NotifyEvent) => boolean;

export interface ChannelEntry {
  channel: Channel;
  broadcast?: Broadcast | true;
}

function entryOf(item: Channel | ChannelEntry): ChannelEntry {
  return "channel" in item ? item : { channel: item };
}

export class ChannelRegistry {
  private readonly items = new Map<string, ChannelEntry>();

  register(channel: Channel, broadcast?: Broadcast | true): void {
    this.items.set(channel.id, broadcast === undefined ? { channel } : { channel, broadcast });
  }

  replace(entries: readonly (Channel | ChannelEntry)[]): void {
    this.items.clear();
    for (const item of entries) {
      const entry = entryOf(item);
      this.items.set(entry.channel.id, entry);
    }
  }

  get(id: string): Channel | undefined {
    return this.items.get(id)?.channel;
  }

  list(): Channel[] {
    return [...this.items.values()].map((entry) => entry.channel);
  }

  ids(): string[] {
    return [...this.items.keys()];
  }

  async send(id: string, message: NotifyEvent): Promise<void> {
    const channel = this.get(id);
    if (channel === undefined) throw new Error(`unknown channel ${id}`);
    await channel.send(message);
  }

  private async broadcast(message: NotifyEvent): Promise<void> {
    const targets = [...this.items.values()].filter((entry) => entry.broadcast === true || entry.broadcast?.(message) === true);
    await Promise.allSettled(targets.map((entry) => entry.channel.send(message)));
  }

  async deliver(targets: string[], message: NotifyEvent): Promise<void> {
    if (targets.length === 0) {
      await this.broadcast(message);
      return;
    }
    for (const id of targets) await this.send(id, message);
  }
}

export async function consumeChannel(channel: Channel, onSignal: (signal: Signal) => Promise<void>, abort?: AbortSignal): Promise<void> {
  if (channel.receive === undefined) return;
  try {
    for await (const signal of channel.receive()) {
      if (abort?.aborted) return;
      await onSignal(signal);
    }
  } catch (error) {
    if (abort?.aborted) return;
    throw error;
  }
}
