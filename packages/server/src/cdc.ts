import type { Store } from "@arise/core";

export interface Change {
  seq: number;
  entity: string;
  entity_id: string;
  op: string;
  ts: number;
}

export class ChangeBroadcaster {
  private listeners = new Set<(c: Change[]) => void>();
  private watermark: number;
  private timer?: NodeJS.Timeout;

  constructor(private store: Store, private intervalMs = 500) {
    const last = store.db.prepare("SELECT COALESCE(MAX(seq),0) AS s FROM change_log").get() as { s: number };
    this.watermark = last.s;
  }

  subscribe(fn: (c: Change[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  tick(): void {
    const changes = this.store.changesSince(this.watermark);
    if (!changes.length) return;
    this.watermark = changes[changes.length - 1]!.seq;
    this.listeners.forEach((fn) => fn(changes));
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
