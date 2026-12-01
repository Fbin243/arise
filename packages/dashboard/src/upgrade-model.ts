import { ApiError } from "@arise/client";
import type { api } from "./api";
import type { UpgradeCheck, UpgradeInspection, UpgradeOperation } from "./upgrade-api";

type Identity = Awaited<ReturnType<typeof api.version>>;
export interface ProgressRecord {
  seq: number;
  text: string;
}

export function appendProgress(records: readonly ProgressRecord[], record: ProgressRecord): ProgressRecord[] {
  if ((records.at(-1)?.seq ?? -1) >= record.seq) return [...records];
  return [...records.slice(-199), record];
}

export function progressText(record: ProgressRecord): string {
  return `${String(record.seq)} ${record.text}`;
}

export function checkText(check: UpgradeCheck | undefined): string {
  if (!check) return "Not checked yet";
  if (check.stale) return `Last check is stale. ${check.reason?.message ?? "Check again before upgrading."}`;
  if (check.reason) return check.reason.message;
  if (check.availability === "up-to-date") return "Up to date";
  if (check.availability === "available" && check.updateAvailable) return `Update available: ${check.latest?.version ?? "unknown"}`;
  return `Updates ${check.availability}`;
}

export function confirmable(review: UpgradeInspection, now: number): boolean {
  return review.canApply && !review.noop && review.token !== null && review.target !== null &&
    review.verification.signed && review.blockers.length === 0 && review.packs.blockers === 0 &&
    review.expiresAt !== null && review.expiresAt > now;
}

export function reloadReady(operation: UpgradeOperation, identity: Identity): boolean {
  const target = operation.target;
  return operation.outcome === "committed" && operation.state === "committed" && operation.error === null &&
    operation.warnings.length === 0 && target !== null &&
    target["version"] === identity.productVersion && target["buildId"] === identity.buildId;
}

export function authFailure(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

export function reconnectDelay(attempt: number, random: number): number {
  return Math.min(10_000, 1000 * 2 ** Math.min(attempt, 4)) * (0.8 + random * 0.2);
}

export function cancellable(operation: UpgradeOperation): boolean {
  return operation.outcome === null && ["empty", "inspected", "staged", "worker-ready", "draining"].includes(operation.state);
}
