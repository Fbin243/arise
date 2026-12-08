import { reconcileProcesses, type ReconcileAction, type ReconcileReport } from "@arise/sdk/process-reconcile";
import { reconcileResources, type ResourceAction, type ResourceReport } from "@arise/sdk/resource-ledger";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { probeProcess, probeProcessGroup } from "@arise/sdk/process";
import { dirname, join } from "node:path";
import { lstatSync } from "node:fs";

type Reconcile = (root: string, options: { dryRun: boolean }) => Promise<ReconcileReport & { resources?: ResourceReport }>;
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
  resources?: ResourceReport & {
    totalActions: number;
    truncated: boolean;
    counts: Partial<Record<ResourceAction["result"], number>>;
  };
}

async function reconcileOwnership(root: string, options: { dryRun: boolean }) {
  const resourceRoot = join(dirname(root), "resources");
  const preview = reconcileResources(resourceRoot, { dryRun: true });
  if (preview.error !== undefined) return { dryRun: options.dryRun, actions: [], resources: preview, error: preview.error };
  let present = true;
  try {
    lstatSync(root);
  } catch (error) {
    if (!(error instanceof Error) || Reflect.get(error, "code") !== "ENOENT") throw error;
    present = false;
  }
  const processes: ReconcileReport = present ? await reconcileProcesses(root, options) : { dryRun: options.dryRun, actions: [] };
  if (processes.error !== undefined) return processes;
  const entries = present ? openProcessLedger(root).read() : [];
  const resources = reconcileResources(resourceRoot, {
    ...options,
    probe: (pid) => {
      const active = entries.some((entry) => entry.owner.pid === pid && probeProcessGroup(entry.process.groupId) !== "empty");
      return active ? { status: "unknown" } : probeProcess(pid);
    },
  });
  return { ...processes, resources, ...(resources.error === undefined ? {} : { error: resources.error }) };
}

function boundedResources(report: ResourceReport): NonNullable<JanitorReport["resources"]> {
  const counts: NonNullable<JanitorReport["resources"]>["counts"] = {};
  for (const action of report.actions) counts[action.result] = (counts[action.result] ?? 0) + 1;
  return {
    ...report,
    totalActions: report.actions.length,
    truncated: report.actions.length > 100,
    counts,
    actions: report.actions.slice(0, 100).map((action) => ({ ...action })),
  };
}

function boundedReport(report: ReconcileReport & { resources?: ResourceReport }): JanitorReport {
  const { resources, ...processes } = report;
  const counts: JanitorReport["counts"] = {};
  for (const action of report.actions) counts[action.result] = (counts[action.result] ?? 0) + 1;
  return {
    ...processes,
    scope: "processes",
    completedAt: Date.now(),
    totalActions: report.actions.length,
    truncated: report.actions.length > 100,
    counts,
    actions: report.actions.slice(0, 100).map((action) => ({ ...action })),
    ...(resources === undefined ? {} : { resources: boundedResources(resources) }),
  };
}

export function janitorSummary(report: JanitorReport): Record<string, unknown> {
  return {
    dryRun: report.dryRun,
    completedAt: report.completedAt,
    totalActions: report.totalActions,
    counts: report.counts,
    resources: report.resources?.counts ?? {},
    ...(report.error === undefined ? {} : { error: report.error }),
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
    private readonly reconcile: Reconcile = reconcileOwnership,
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
