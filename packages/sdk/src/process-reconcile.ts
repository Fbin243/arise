import { probeProcess, probeProcessGroup, type ProcessIdentity, type ProcessObservation } from "./process-identity.js";
import { openProcessLedger, type ProcessLedger, type ProcessRecord } from "./process-ledger.js";

const active = new Set<string>();

export interface ReconcileOptions {
  dryRun?: boolean;
  now?: number;
  probe?: (pid: number) => ProcessObservation;
  groupProbe?: (groupId: number) => "present" | "empty" | "unknown";
  signal?: (group: number, signal: NodeJS.Signals) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface ReconcileAction {
  id: string;
  pid: number;
  result: "live-owner" | "grace" | "unknown" | "identity-changed" | "would-stop" | "stopped" | "removed" | "capped";
}

export interface ReconcileReport {
  dryRun: boolean;
  actions: ReconcileAction[];
  error?: string;
}

function matches(current: ProcessObservation, expected: ProcessIdentity): boolean {
  return current.status === "alive" && current.identity.startId === expected.startId && current.identity.groupId === expected.groupId;
}

function state(entry: ProcessRecord, options: ReconcileOptions): ReconcileAction["result"] | undefined {
  if ((options.now ?? Date.now()) - entry.createdAt < 60_000) return "grace";
  const probe = options.probe ?? probeProcess;
  const owner = probe(entry.owner.pid);
  const child = probe(entry.process.pid);
  if (owner.status === "unknown" || child.status === "unknown") return "unknown";
  if (matches(owner, entry.owner)) return "live-owner";
  if (child.status === "dead") return (options.groupProbe ?? probeProcessGroup)(entry.process.groupId) === "empty" ? "removed" : "unknown";
  if (!matches(child, entry.process) || entry.process.pid <= 1 || entry.process.pid === process.pid) return "identity-changed";
  const self = probe(process.pid);
  if (self.status !== "alive" || self.identity.groupId === entry.process.groupId) return "unknown";
  return undefined;
}

async function stop(entry: ProcessRecord, options: ReconcileOptions): Promise<ReconcileAction["result"]> {
  const signal = options.signal ?? ((group, kind) => process.kill(-group, kind));
  const sleep = options.sleep ?? Bun.sleep;
  const before = state(entry, options);
  if (before !== undefined) return before;
  signal(entry.process.groupId, "SIGTERM");
  await sleep(2000);
  const after = state(entry, options);
  if (after !== undefined) return after;
  signal(entry.process.groupId, "SIGKILL");
  return "stopped";
}

async function action(entry: ProcessRecord, options: ReconcileOptions, capped: boolean): Promise<ReconcileAction["result"]> {
  const initial = state(entry, options);
  if (initial !== undefined) return initial;
  if (capped) return "capped";
  if (options.dryRun) return "would-stop";
  return await stop(entry, options);
}

async function reconcile(ledger: ProcessLedger, options: ReconcileOptions, report: ReconcileReport): Promise<void> {
  const entries = ledger.read().sort((a, b) => a.createdAt - b.createdAt);
  let killed = 0;
  for (const entry of entries) {
    const capped = killed >= 25;
    if (!capped && state(entry, options) === undefined) killed++;
    let result = await action(entry, options, capped);
    if (result === "removed" && !report.dryRun) result = state(entry, options) ?? "unknown";
    if (result === "removed" && !report.dryRun) ledger.remove(entry);
    report.actions.push({ id: entry.id, pid: entry.process.pid, result });
  }
}

export async function reconcileProcesses(root: string, options: ReconcileOptions = {}): Promise<ReconcileReport> {
  const report: ReconcileReport = { dryRun: options.dryRun ?? false, actions: [] };
  let acquired: string | undefined;
  try {
    const ledger = openProcessLedger(root);
    if (active.has(ledger.root)) throw new Error("ownership reconciliation already running");
    active.add(ledger.root);
    acquired = ledger.root;
    await reconcile(ledger, options, report);
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (acquired !== undefined) active.delete(acquired);
  }
  return report;
}
