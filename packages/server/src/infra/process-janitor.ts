import { reconcileProcesses, type ReconcileAction, type ReconcileReport } from "@arise/sdk/process-reconcile";

type Reconcile = (root: string, options: { dryRun: boolean }) => Promise<ReconcileReport>;
type Schedule = (tick: () => void, ms: number) => () => void;

const schedule: Schedule = (tick, ms) => {
  const timer = setInterval(tick, ms);
  timer.unref();
  return () => clearInterval(timer);
};

export interface JanitorReport extends ReconcileReport {
  scope: "processes";
  completedAt: number;
  totalActions: number;
  truncated: boolean;
  counts: Partial<Record<ReconcileAction["result"], number>>;
}

function boundedReport(report: ReconcileReport): JanitorReport {
  const counts: JanitorReport["counts"] = {};
  for (const action of report.actions) counts[action.result] = (counts[action.result] ?? 0) + 1;
  return {
    ...report,
    scope: "processes",
    completedAt: Date.now(),
    totalActions: report.actions.length,
    truncated: report.actions.length > 100,
    counts,
    actions: report.actions.slice(0, 100).map((action) => ({ ...action })),
  };
}

export class ProcessJanitor {
  private cancel: (() => void) | undefined;
  private pending: Promise<JanitorReport> | undefined;
  private last: JanitorReport | undefined;
  private readonly listeners = new Set<(report: JanitorReport) => void>();

  constructor(
    private readonly root: string,
    private readonly report: (report: JanitorReport) => void,
    private readonly reconcile: Reconcile = reconcileProcesses,
    private readonly every: Schedule = schedule,
  ) {}

  start(): void {
    this.stop();
    const tick = (): void => {
      void this.run().then(
        () => undefined,
        (error: unknown) => process.stderr.write(`arise: ownership reconciliation failed: ${String(error)}\n`),
      );
    };
    this.cancel = this.every(tick, 15 * 60_000);
    tick();
  }

  stop(): void {
    this.cancel?.();
    this.cancel = undefined;
  }

  status(): { scope: "processes"; running: boolean; last: JanitorReport | undefined } {
    return structuredClone({ scope: "processes", running: this.pending !== undefined, last: this.last });
  }

  subscribe(listener: (report: JanitorReport) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  run(dryRun = false): Promise<JanitorReport> {
    if (this.pending !== undefined)
      return Promise.resolve(boundedReport({ dryRun, actions: [], error: "ownership reconciliation already running" }));
    this.pending = this.reconcile(this.root, { dryRun })
      .then(boundedReport)
      .then((result) => {
        if (!dryRun) {
          this.last = structuredClone(result);
          this.report(structuredClone(result));
          for (const listener of this.listeners) listener(structuredClone(result));
        }
        return result;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
}
