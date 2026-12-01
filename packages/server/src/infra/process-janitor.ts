import { reconcileProcesses, type ReconcileReport } from "@arise/sdk/process-reconcile";

type Reconcile = (root: string, options: { dryRun: boolean }) => Promise<ReconcileReport>;
type Schedule = (tick: () => void, ms: number) => () => void;

const schedule: Schedule = (tick, ms) => {
  const timer = setInterval(tick, ms);
  timer.unref();
  return () => clearInterval(timer);
};

export class ProcessJanitor {
  private cancel: (() => void) | undefined;
  private pending: Promise<ReconcileReport> | undefined;
  private last: ReconcileReport | undefined;

  constructor(
    private readonly root: string,
    private readonly report: (report: ReconcileReport) => void,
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

  status(): { running: boolean; last: ReconcileReport | undefined } {
    return { running: this.pending !== undefined, last: this.last };
  }

  run(dryRun = false): Promise<ReconcileReport> {
    if (this.pending !== undefined) return Promise.resolve({ dryRun, actions: [], error: "ownership reconciliation already running" });
    this.pending = this.reconcile(this.root, { dryRun })
      .then((result) => {
        if (!dryRun) {
          this.last = result;
          this.report(result);
        }
        return result;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
}
