import { type EmittedEvent, type StatusHint, type WebhookParseContext, z } from "@arise/sdk";
import { type CheckCompletion, failedSummary, latestCompletion } from "./checks.js";
import { completionHistory, newestRecorded } from "./completions.js";
import type { PrSnapshot } from "./types.js";

const base = { repo: z.string(), pr: z.coerce.number() };

export const EVENTS = {
  "github.checks.completed": z.looseObject({
    ...base,
    sha: z.string(),
    state: z.enum(["success", "failure"]),
    url: z.string(),
    failed: z.string().optional(),
  }),
  "github.ci.finished": z.looseObject({
    ...base,
    sha: z.string(),
    state: z.enum(["success", "failure"]),
    url: z.string(),
    failed: z.string().optional(),
  }),
  "github.review.changes": z.looseObject({ ...base, sha: z.string(), url: z.string() }),
  "github.pr.conflict": z.looseObject({ ...base, sha: z.string(), url: z.string() }),
  "github.pr.merged": z.looseObject({ ...base, url: z.string() }),
  "github.deployment.failed": z.looseObject({ repo: z.string(), sha: z.string(), reason: z.string() }),
};

type AcceptCompletion = (state: "success" | "failure", observed: (CheckCompletion & { name: string }) | undefined) => boolean;
type EventKeys = WebhookParseContext["eventKeys"];
const CHECKS_COMPLETED = "github.checks.completed";

function hasPendingRetry(
  checks: PrSnapshot["checks"],
  prefix: string,
  prior: (CheckCompletion & { name?: string | undefined }) | undefined,
  eventKeys: EventKeys,
): boolean {
  const pending = checks.filter(({ state, id }) => state === "pending" && id !== undefined);
  if (prior !== undefined && pending.some(({ id, name }) => id === prior.id || name === prior.name)) return true;
  if (pending.length === 0) return false;
  const labels = [...new Set(pending.map(({ name }) => name))];
  return newestRecorded(eventKeys?.(CHECKS_COMPLETED, prefix, labels) ?? [], prefix) !== undefined;
}

function ciEvents(
  head: string,
  snap: PrSnapshot,
  payload: { repo: string; pr: number; sha: string; url: string; state: "success" | "failure"; failed?: string },
  accepts: AcceptCompletion,
): EmittedEvent[] {
  const completion = latestCompletion(snap.checks, payload.state);
  if (!accepts(payload.state, completion)) return [];
  const suffix = completion === undefined ? "" : `:${completion.id}:${completion.time}`;
  return [
    {
      name: CHECKS_COMPLETED,
      payload,
      key: `${head}:checks:${payload.state}${suffix}`,
      ...(completion === undefined ? {} : { keyLabel: completion.name }),
    },
    { name: "github.ci.finished", payload, key: `${head}:${payload.state}${suffix}` },
  ];
}

export function eventsFromSnapshot(
  repo: string,
  snap: PrSnapshot,
  ciOptional: boolean,
  accepts: AcceptCompletion = () => true,
): EmittedEvent[] {
  const id = `${repo}#${snap.number}`;
  const head = `${id}@${snap.headSha}`;
  const common = { repo, pr: snap.number, sha: snap.headSha, url: snap.url };
  const out: EmittedEvent[] = [];
  const green = snap.ciState === "success" || (snap.ciState === "none" && ciOptional);
  if (green) {
    out.push(...ciEvents(head, snap, { ...common, state: "success" }, accepts));
  }
  if (snap.ciState === "failure") {
    out.push(...ciEvents(head, snap, { ...common, state: "failure", failed: failedSummary(snap) }, accepts));
  }
  if (snap.changesRequested) out.push({ name: "github.review.changes", payload: common, key: `${id}@${snap.headSha}:review` });
  if (snap.conflict) out.push({ name: "github.pr.conflict", payload: common, key: `${id}@${snap.headSha}:conflict` });
  if (snap.merged) out.push({ name: "github.pr.merged", payload: { repo, pr: snap.number, url: snap.url }, key: `${id}:merged` });
  return out;
}

export function observeSnapshots() {
  const history = completionHistory();
  return (
    repo: string,
    snap: PrSnapshot,
    ciOptional: boolean,
    context: { saved?: unknown; eventKeys?: EventKeys; requiredChecks?: readonly string[] } = {},
  ) => {
    const head = `${repo}#${snap.number}@${snap.headSha}`;
    const required = [...new Set(context.requiredChecks)].sort();
    const scope = required.length === 0 ? head : JSON.stringify([head, required]);
    const entry = history(scope, context.saved);
    const events = eventsFromSnapshot(repo, snap, ciOptional, (outcome, observed) => {
      const prefix = `${head}:checks:${outcome}:`;
      if (observed === undefined)
        return outcome !== "failure" || !hasPendingRetry(snap.checks, prefix, entry.state.failure, context.eventKeys);
      const recorded = newestRecorded(context.eventKeys?.(CHECKS_COMPLETED, prefix, required) ?? [], prefix);
      return entry.accepts(outcome, observed, recorded);
    });
    return { events, state: entry.state };
  };
}

export function hintOf(snap: PrSnapshot): StatusHint {
  if (snap.ciState === "failure") return { status: "ci_failed", lane: "waiting" };
  if (snap.changesRequested) return { status: "changes_requested", lane: "waiting" };
  if (snap.conflict) return { status: "merge_conflict", lane: "waiting" };
  if (snap.draft) return { status: "draft", lane: "waiting" };
  if (snap.ciState === "success" && snap.approved) return { status: "mergeable", lane: "waiting" };
  if (snap.approved) return { status: "approved", lane: "waiting" };
  if (snap.reviewPending) return { status: "review_pending", lane: "waiting" };
  return { status: "pr_open", lane: "waiting" };
}
