import type { BusEvent } from "@arise/sdk/plugin";
import type { EventBus } from "../bus.js";
import { matches } from "../engine/template.js";
import type { Store } from "../store/index.js";
import type { StoredEvent } from "../store/events.js";
import type { SubscriptionRow } from "../store/subscriptions.js";
import type { TriggerEngine } from "../triggers/engine.js";
import { JOB_EVENT_MATCHED, JOB_HANDLER } from "./kinds.js";
import type { JobWorker } from "./worker.js";

export class Outbox {
  private draining = false;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly worker: JobWorker,
    private readonly triggers?: TriggerEngine,
  ) {}

  drain(now: number = Date.now()): number {
    if (this.draining) return 0;
    this.draining = true;
    let total = 0;
    try {
      for (let events = this.store.events.unpublished(); events.length > 0; events = this.store.events.unpublished()) {
        for (const event of events) {
          this.store.withTx(() => {
            this.route(event, now);
            this.store.events.markPublished(event.id, now);
          });
        }
        total += events.length;
      }
    } finally {
      this.draining = false;
    }
    return total;
  }

  private route(event: StoredEvent, now: number): void {
    this.notify(event, now);
    this.matchSubs(event, now);
    this.matchTriggers(event, now);
  }

  private notify(event: BusEvent, now: number): void {
    const errors = this.bus.publish(event);
    for (const [i, error] of errors.entries()) {
      this.worker.enqueue({
        kind: JOB_HANDLER,
        payload: { eventId: event.id, name: event.name, index: i, message: error.message },
        runAt: now,
        dedupeKey: `handler:${event.id}:${String(i)}`,
      });
    }
  }

  private matchSubs(event: StoredEvent, now: number): void {
    const key = event.key ?? undefined;
    for (const sub of this.store.subscriptions.matching(event.name, key)) {
      if (!this.hits(sub, event)) continue;
      this.store.subscriptions.setCursor(sub.id, event.rowid);
      this.worker.enqueue({
        kind: JOB_EVENT_MATCHED,
        payload: { questId: sub.questId, stepId: sub.stepId, eventId: event.id, name: event.name },
        runAt: now,
        dedupeKey: `matched:${sub.questId}:${sub.stepId}:${event.id}`,
      });
    }
  }

  private hits(sub: SubscriptionRow, event: StoredEvent): boolean {
    if (event.rowid <= sub.cursor) return false;
    if (sub.correlationKey !== null && sub.correlationKey !== event.key) return false;
    return matches(event.payload, sub.matchExpr);
  }

  private matchTriggers(event: StoredEvent, now: number): void {
    this.triggers?.consider(event, now);
  }
}
