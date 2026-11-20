import type { Store } from "@arise/core";

export interface Change {
  seq: number;
  entity: string;
  entity_id: string;
  op: string;
  ts: number;
}

export class ChangeBroadcaster {
  private readonly listeners = new Set<(c: Change[]) => void>();
  private watermark: number;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly store: Store,
    private readonly intervalMs = 500,
  ) {
    this.watermark = store.changes.latest();
  }

  subscribe(fn: (c: Change[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  tick(): void {
    const changes = this.store.changes.since(this.watermark);
    const last = changes.at(-1);
    if (last === undefined) return;
    this.watermark = last.seq;
    this.listeners.forEach((fn) => fn(changes));
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
