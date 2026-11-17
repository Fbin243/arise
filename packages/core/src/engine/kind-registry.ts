import type { KindSets } from "../registry/validate.js";
import type { StepKind } from "./context.js";
import { KINDS } from "./kinds.js";
import { BUILTIN_WATCHER_KINDS, type WatcherKind } from "./watchers.js";

export class KindRegistry {
  readonly steps = new Map<string, StepKind>(Object.entries(KINDS));
  readonly watchers = new Map<string, WatcherKind>(BUILTIN_WATCHER_KINDS.map((k) => [k.id, k]));

  registerStep(kind: StepKind): void {
    this.steps.set(kind.id, kind);
  }

  registerWatcher(kind: WatcherKind): void {
    this.watchers.set(kind.id, kind);
  }

  step(id: string): StepKind {
    const k = this.steps.get(id);
    if (!k) throw new Error(`unknown step kind ${id}`);
    return k;
  }

  sets(): KindSets {
    return { steps: new Set(this.steps.keys()), watchers: new Set(this.watchers.keys()) };
  }
}
