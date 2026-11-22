import type { AriseConfig } from "../config.js";
import type { Store } from "../store/index.js";

export class RunningLedger {
  private readonly ids = new Set<string>();
  private readonly listeners: (() => void)[] = [];

  add(questId: string): void {
    this.ids.add(questId);
  }

  remove(questId: string): void {
    this.ids.delete(questId);
    for (const listener of [...this.listeners]) listener();
  }

  onRelease(listener: () => void): void {
    this.listeners.push(listener);
  }

  has(questId: string): boolean {
    return this.ids.has(questId);
  }

  blockedBy(store: Store, limits: AriseConfig["limits"], questId: string): string | undefined {
    for (const [key, value] of Object.entries(store.labels.all(questId))) {
      const max = limits.byLabel[key]?.[value]?.maxConcurrent;
      if (max === undefined) continue;
      const running = store.labels.questsWith(key, value).filter((id) => id !== questId && this.ids.has(id));
      if (running.length >= max) return `${key}=${value}`;
    }
    return undefined;
  }
}
