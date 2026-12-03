import { type EmittedEvent, type StatusHint, z } from "@arise/sdk";
import { completionKey, failedSummary } from "./checks.js";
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

export function eventsFromSnapshot(repo: string, snap: PrSnapshot, ciOptional: boolean): EmittedEvent[] {
  const id = `${repo}#${snap.number}`;
  const common = { repo, pr: snap.number, sha: snap.headSha, url: snap.url };
  const out: EmittedEvent[] = [];
  const green = snap.ciState === "success" || (snap.ciState === "none" && ciOptional);
  if (green) {
    const payload = { ...common, state: "success" as const };
    const completion = completionKey(snap.checks, payload.state);
    out.push({ name: "github.checks.completed", payload, key: `${id}@${snap.headSha}:checks:success${completion}` });
    out.push({ name: "github.ci.finished", payload, key: `${id}@${snap.headSha}:success${completion}` });
  }
  if (snap.ciState === "failure") {
    const payload = { ...common, state: "failure" as const, failed: failedSummary(snap) };
    const completion = completionKey(snap.checks, payload.state);
    out.push({ name: "github.checks.completed", payload, key: `${id}@${snap.headSha}:checks:failure${completion}` });
    out.push({ name: "github.ci.finished", payload, key: `${id}@${snap.headSha}:failure${completion}` });
  }
  if (snap.changesRequested) out.push({ name: "github.review.changes", payload: common, key: `${id}@${snap.headSha}:review` });
  if (snap.conflict) out.push({ name: "github.pr.conflict", payload: common, key: `${id}@${snap.headSha}:conflict` });
  if (snap.merged) out.push({ name: "github.pr.merged", payload: { repo, pr: snap.number, url: snap.url }, key: `${id}:merged` });
  return out;
}

export function hintOf(snap: PrSnapshot): StatusHint {
  if (snap.ciState === "failure") return { status: "ci_failed", lane: "waiting" };
  if (snap.changesRequested) return { status: "changes_requested", lane: "waiting" };
  if (snap.conflict) return { status: "merge_conflict", lane: "waiting" };
  if (snap.draft) return { status: "draft", lane: "waiting" };
  if (snap.ciState === "success" && snap.approved) return { status: "mergeable", lane: "ready" };
  if (snap.approved) return { status: "approved", lane: "waiting" };
  if (snap.reviewPending) return { status: "review_pending", lane: "waiting" };
  return { status: "pr_open", lane: "waiting" };
}
