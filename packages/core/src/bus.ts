import type { BusEvent } from "@arise/sdk/plugin";
import type { Store } from "./store/index.js";
import { routingEventProblem } from "./routing/request.js";

export type EventListener = (event: BusEvent) => void;

export const CORE_EVENT_PREFIX = "quest.";
export const FREE_EVENT_PREFIX = "custom.";

export type EventValidator = (name: string, payload: Record<string, unknown>, repoId?: string, source?: string) => string | null;

export function repoScope(repoId: string | null | undefined): { repoId?: string } {
  return repoId === null || repoId === undefined ? {} : { repoId };
}

export class EventBus {
  private readonly listeners = new Map<string, Set<EventListener>>();
  validate: EventValidator = () => null;
  listenerErrors = 0;
  afterEmit: ((event: BusEvent) => void) | undefined;

  constructor(private readonly store: Store) {}

  emit(
    name: string,
    payload: Record<string, unknown>,
    opts: { id?: string; key?: string; keyLabel?: string; source?: string; repoId?: string } = {},
  ): BusEvent | undefined {
    const source = opts.source ?? "core";
    const problem = routingEventProblem(name, payload, source) ?? this.validate(name, payload, opts.repoId, source);
    if (problem !== null) throw new Error(`event ${name}: ${problem}`);
    const event = this.store.addEvent(
      {
        ...(opts.id === undefined ? {} : { id: opts.id }),
        name,
        payload,
        source,
        ...(opts.key === undefined ? {} : { key: opts.key }),
      },
      opts.keyLabel,
    );
    if (event !== undefined && !this.store.inTransaction()) this.afterEmit?.(event);
    return event;
  }

  on(name: string, fn: EventListener): () => void {
    const set = this.listeners.get(name) ?? new Set<EventListener>();
    set.add(fn);
    this.listeners.set(name, set);
    return () => set.delete(fn);
  }

  publish(event: BusEvent): Error[] {
    const errors: Error[] = [];
    for (const fn of [...(this.listeners.get(event.name) ?? []), ...(this.listeners.get("*") ?? [])]) {
      try {
        fn(event);
      } catch (e) {
        this.listenerErrors++;
        errors.push(e instanceof Error ? e : new Error(String(e)));
      }
    }
    return errors;
  }
}
