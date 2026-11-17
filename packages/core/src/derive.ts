export type Activity = "active" | "idle" | "waiting_input" | "blocked" | "exited";

export interface QuestFacts {
  terminated: boolean;
  merged: boolean;
  needsHuman: boolean;
  planWait?: "answers" | "approval";
  approvalWait?: boolean;
  stepsComplete?: boolean;
  activity: Activity;
  pr?: {
    draft: boolean;
    ciState: "pending" | "success" | "failure" | "none";
    changesRequested: boolean;
    conflict: boolean;
    approved: boolean;
    reviewPending: boolean;
  };
}

export type DisplayStatus =
  | "cleared"
  | "terminated"
  | "needs_input"
  | "awaiting_answers"
  | "awaiting_plan"
  | "awaiting_approval"
  | "ci_failed"
  | "changes_requested"
  | "merge_conflict"
  | "draft"
  | "mergeable"
  | "approved"
  | "review_pending"
  | "pr_open"
  | "working"
  | "idle";

export type Lane = "working" | "needs_you" | "in_review" | "ready_to_merge" | "cleared";

export function deriveStatus(f: QuestFacts): DisplayStatus {
  if (f.merged) return "cleared";
  if (f.terminated) return "terminated";
  if (f.stepsComplete) return "cleared";
  if (f.planWait === "answers") return "awaiting_answers";
  if (f.planWait === "approval") return "awaiting_plan";
  if (f.approvalWait) return "awaiting_approval";
  if (f.needsHuman || f.activity === "waiting_input" || f.activity === "blocked") return "needs_input";
  const pr = f.pr;
  if (pr) {
    if (pr.ciState === "failure") return "ci_failed";
    if (pr.changesRequested) return "changes_requested";
    if (pr.conflict) return "merge_conflict";
    if (pr.draft) return "draft";
    if (pr.ciState === "success" && pr.approved) return "mergeable";
    if (pr.approved) return "approved";
    if (pr.reviewPending) return "review_pending";
    return "pr_open";
  }
  return f.activity === "active" ? "working" : "idle";
}

export function laneOf(s: DisplayStatus): Lane {
  switch (s) {
    case "cleared":
    case "terminated":
      return "cleared";
    case "needs_input":
    case "awaiting_answers":
    case "awaiting_plan":
    case "awaiting_approval":
      return "needs_you";
    case "mergeable":
      return "ready_to_merge";
    case "ci_failed":
    case "changes_requested":
    case "merge_conflict":
    case "draft":
    case "approved":
    case "review_pending":
    case "pr_open":
      return "in_review";
    case "working":
    case "idle":
      return "working";
  }
}

export const LANE_ORDER: Lane[] = ["needs_you", "working", "in_review", "ready_to_merge", "cleared"];
