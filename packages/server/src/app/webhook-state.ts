import type { HookPayload } from "./webhook-process.js";

interface Pending {
  view: HookPayload;
  count: number;
  first: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  due: number;
  run: (view: HookPayload, count: number) => Promise<void>;
}

export interface CoalesceOptions {
  windowSec: number;
  maxWaitSec?: number | undefined;
}

const DEFAULT_MAX_WAIT_FACTOR = 10;

export class HookState {
  private readonly hits = new Map<string, number[]>();
  private readonly pending = new Map<string, Pending>();
  private readonly background = new Set<Promise<unknown>>();
  private paused = false;

  allow(id: string, perMinute: number | undefined, now = Date.now()): boolean {
    if (perMinute === undefined) return true;
    const recent = (this.hits.get(id) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= perMinute) {
      this.hits.set(id, recent);
      return false;
    }
    this.hits.set(id, [...recent, now]);
    return true;
  }

  coalesce(key: string, o: CoalesceOptions, pending: { view: HookPayload; run: Pending["run"] }, now = Date.now()): number {
    const { view, run } = pending;
    const existing = this.pending.get(key);
    const first = existing?.first ?? now;
    const count = (existing?.count ?? 0) + 1;
    if (existing !== undefined) clearTimeout(existing.timer);
    const maxWait = (o.maxWaitSec ?? o.windowSec * DEFAULT_MAX_WAIT_FACTOR) * 1000;
    const delay = Math.max(0, Math.min(o.windowSec * 1000, first + maxWait - now));
    this.pending.set(key, { view, count, first, timer: undefined, due: now + delay, run });
    if (!this.paused) this.arm(key, now);
    return count;
  }

  pause(): void {
    this.paused = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.timer = undefined;
    }
  }

  resume(now = Date.now()): void {
    if (!this.paused) return;
    this.paused = false;
    for (const key of this.pending.keys()) this.arm(key, now);
  }

  private arm(key: string, now: number): void {
    const pending = this.pending.get(key);
    if (pending === undefined) return;
    pending.timer = setTimeout(
      () => {
        if (this.paused) return;
        const hit = this.pending.get(key);
        this.pending.delete(key);
        if (hit !== undefined) this.track(hit.run(hit.view, hit.count));
      },
      Math.max(0, pending.due - now),
    );
  }

  track(work: Promise<unknown>): void {
    this.background.add(work);
    void work.finally(() => this.background.delete(work));
  }

  async idle(): Promise<void> {
    while (this.background.size > 0 || (!this.paused && this.pending.size > 0))
      await Promise.allSettled([...this.background, new Promise((r) => setTimeout(r, 10))]);
  }

  async drain(): Promise<void> {
    while (this.background.size > 0) await Promise.allSettled([...this.background]);
  }

  pendingCount(): number {
    return this.pending.size;
  }

  close(): void {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }
}
