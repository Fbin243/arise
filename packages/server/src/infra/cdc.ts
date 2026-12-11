import type { Store } from "@arise/core";
import type { ChangeNotice } from "@arise/sdk/ports";

export interface FilesystemNotice {
  entity: "registry" | "config" | "cron" | "extensions";
  entity_id: string;
  repoId: string | null;
  kind?: string;
  applied: boolean;
}

export type Change = ChangeNotice & { repoId?: string | null; kind?: string; jobKey?: string; applied?: boolean };

export class ChangeBroadcaster {
  private readonly listeners = new Set<(c: Change[]) => void>();
  private watermark: number;
  private transitionMark: number;
  private timer?: NodeJS.Timeout;
  private diskSequence = 0;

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

  publishFilesystem(notices: FilesystemNotice[]): void {
    const ts = Date.now();
    const changes = notices.map(
      (notice): Change => ({
        ...notice,
        seq: --this.diskSequence,
        op: "disk",
        ts,
        questId: null,
      }),
    );
    if (changes.length > 0) this.listeners.forEach((fn) => fn(changes));
  }

  publishRuntimeForms(questId: string): void {
    const change: Change = { entity: "runtime_forms", entity_id: questId, questId, seq: --this.diskSequence, op: "update", ts: Date.now() };
    this.listeners.forEach((fn) => fn([change]));
  }

  tick(): void {
    const logged = this.store.changes.since(this.watermark).map((row): Change => {
      const questId = this.questOf(row.entity, row.entity_id);
      const jobKey = row.entity === "cron_runs" ? this.store.cron.run(row.entity_id)?.job_key : undefined;
      return { ...row, questId, ...(jobKey === undefined ? {} : { jobKey }) };
    });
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
