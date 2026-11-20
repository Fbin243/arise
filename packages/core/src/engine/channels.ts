import type { Channel, Signal } from "@arise/sdk/plugin";
import type { NotifierPort, NotifyEvent } from "@arise/sdk/ports";

export class ChannelRegistry {
  private readonly items = new Map<string, Channel>();

  constructor(private readonly fallback?: NotifierPort) {}

  register(channel: Channel): void {
    this.items.set(channel.id, channel);
  }

  replace(channels: readonly Channel[]): void {
    this.items.clear();
    for (const channel of channels) this.items.set(channel.id, channel);
  }

  get(id: string): Channel | undefined {
    return this.items.get(id);
  }

  list(): Channel[] {
    return [...this.items.values()];
  }

  ids(): string[] {
    return [...this.items.keys()];
  }

  async send(id: string, message: NotifyEvent): Promise<void> {
    const channel = this.items.get(id);
    if (channel !== undefined) {
      await channel.send(message);
      return;
    }
    if (this.fallback !== undefined) {
      await this.fallback.notify({ ...message, deliver: [id] });
      return;
    }
    throw new Error(`unknown channel ${id}`);
  }

  async deliver(targets: string[], message: NotifyEvent): Promise<void> {
    if (targets.length === 0) {
      if (this.fallback !== undefined) await this.fallback.notify(message);
      return;
    }
    for (const id of targets) await this.send(id, message);
  }
}

export function notifierChannel(id: string, port: NotifierPort): Channel {
  return { id, send: (message) => port.notify(message) };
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
