import type { BusEvent } from "@arise/sdk/plugin";
import type { Store } from "./store/index.js";

export type EventListener = (event: BusEvent) => void;

export const CORE_EVENT_PREFIX = "quest.";
export const FREE_EVENT_PREFIX = "custom.";

export type EventValidator = (name: string, payload: Record<string, unknown>) => string | null;

export class EventBus {
  private readonly listeners = new Map<string, Set<EventListener>>();
  validate: EventValidator = () => null;
  listenerErrors = 0;

  constructor(private readonly store: Store) {}

  emit(name: string, payload: Record<string, unknown>, opts: { key?: string; source?: string } = {}): BusEvent | undefined {
    const problem = this.validate(name, payload);
    if (problem !== null) throw new Error(`event ${name}: ${problem}`);
    const event = this.store.events.add({
      name,
      payload,
      source: opts.source ?? "core",
      ...(opts.key === undefined ? {} : { key: opts.key }),
    });
    if (event === undefined) return undefined;
    for (const fn of [...(this.listeners.get(name) ?? []), ...(this.listeners.get("*") ?? [])]) {
      try {
        fn(event);
      } catch {
        this.listenerErrors++;
      }
    }
    return event;
  }

  on(name: string, fn: EventListener): () => void {
    const set = this.listeners.get(name) ?? new Set<EventListener>();
    set.add(fn);
    this.listeners.set(name, set);
    return () => set.delete(fn);
  }
}
