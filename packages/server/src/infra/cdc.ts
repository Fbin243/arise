import type { Store } from "@arise/core";
import type { ChangeNotice } from "@arise/sdk/ports";

export type Change = ChangeNotice;

export class ChangeBroadcaster {
  private readonly listeners = new Set<(c: Change[]) => void>();
  private watermark: number;
  private transitionMark: number;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly store: Store,
    private readonly intervalMs = 500,
  ) {
    this.watermark = store.changes.latest();
    this.transitionMark = store.transitions.latest();
  }

  subscribe(fn: (c: Change[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  tick(): void {
    const logged = this.store.changes.since(this.watermark).map((row) => ({ ...row, questId: this.questOf(row.entity, row.entity_id) }));
    const steps = this.store.transitions
      .since(this.transitionMark)
      .map(
        (row): Change => ({ seq: row.id, entity: "step_transitions", entity_id: row.stepId, op: row.to, ts: row.at, questId: row.questId }),
      );
    const lastLog = logged.at(-1);
    const lastStep = steps.at(-1);
    if (lastLog === undefined && lastStep === undefined) return;
    if (lastLog !== undefined) this.watermark = lastLog.seq;
    if (lastStep !== undefined) this.transitionMark = lastStep.seq;
    const changes = [...logged, ...steps];
    this.listeners.forEach((fn) => fn(changes));
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private questOf(entity: string, id: string): string | null {
    if (entity === "quests") return id;
    if (entity === "quest_events") return this.store.questEvents.questIdOf(id) ?? null;
    return null;
  }
}
