import type { StepFacts } from "./step-facts.js";
import { type Activity, type DisplayStatus, type QuestFacts, deriveStatus, laneOf } from "./derive.js";
import type { PrSnapshot } from "./ports.js";
import type { PlanState, PrRow, QuestRow, Store } from "./store.js";

export type Stage = string;

export interface NudgeTargets {
  ci: string;
  review: string;
}

export const DEFAULT_NUDGE_TARGETS: NudgeTargets = { ci: "ci-fixer", review: "implementer" };

export interface CostMeta {
  model?: string;
  step?: string;
  sessionId?: string;
}

export interface NudgeEvent {
  questId: string;
  target: string;
  body: string;
}

const PLAN_WAIT: Partial<Record<PlanState, "answers" | "approval">> = { asking: "answers", approval: "approval" };

const RESUME_EVENT: Partial<Record<PlanState, string>> = { answered: "plan_answers", revising: "plan_feedback", approved: "plan_approved" };

export class Lifecycle {
  private readonly nudgeListeners: ((n: NudgeEvent) => void)[] = [];
  constructor(
    private readonly store: Store,
    private readonly targets: NudgeTargets = DEFAULT_NUDGE_TARGETS,
  ) {}

  onNudge(fn: (n: NudgeEvent) => void): void {
    this.nudgeListeners.push(fn);
  }

  createQuest(repoId: string, prompt: string, pipeline = "code-quest"): string {
    const id = this.store.id();
    const now = Date.now();
    const title = prompt.split("\n")[0] ?? "";
    this.store.db
      .prepare("INSERT INTO quests(id, repo_id, title, prompt, branch, pipeline, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, repoId, title, prompt, `arise/${id.slice(0, 8)}`, pipeline, now, now);
    this.event(id, "queued", title);
    return id;
  }

  event(questId: string, kind: string, detail: string): void {
    this.store.db
      .prepare("INSERT INTO quest_events(id, quest_id, kind, detail, ts) VALUES (?,?,?,?,?)")
      .run(this.store.id(), questId, kind, detail, Date.now());
  }

  private touch(questId: string, sets: Record<string, string | number | null>): void {
    const keys = Object.keys(sets);
    const sql = `UPDATE quests SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`;
    this.store.db.prepare(sql).run(...keys.map((k) => sets[k]), Date.now(), questId);
  }

  setStage(questId: string, stage: Stage): void {
    const sets: Record<string, string | number | null> = { stage };
    const q = this.store.mustQuest(questId);
    if (q.started_at === null || (stage === "planning" && q.plan_state === "none")) sets.started_at = Date.now();
    this.touch(questId, sets);
    this.event(questId, "stage", stage);
  }

  setActivity(questId: string, activity: Activity): void {
    this.touch(questId, { activity });
  }

  setWorkspace(questId: string, worktree: string, sessionId?: string): void {
    this.touch(questId, { worktree, ...(sessionId ? { session_id: sessionId } : {}) });
  }

  switchWorktree(questId: string, worktree: string, branch: string): void {
    const q = this.store.mustQuest(questId);
    this.touch(questId, { worktree, branch, session_id: null, plan_session_id: null });
    this.event(questId, "worktree_switched", `${q.worktree ?? "none"} -> ${worktree}`);
  }

  setPlanSession(questId: string, sessionId: string): void {
    this.touch(questId, { plan_session_id: sessionId });
  }

  setPlanMode(questId: string, mode: string | null): void {
    this.touch(questId, { plan_mode: mode });
  }

  awaitPlan(questId: string, state: "asking" | "approval", text: string): void {
    const q = this.store.mustQuest(questId);
    const sets: Record<string, string | number | null> = {
      plan_state: state,
      wait_since: Date.now(),
      activity: "waiting_input",
    };
    if (state === "asking") {
      sets.pending_questions = text;
      sets.question_rounds = q.question_rounds + 1;
    } else {
      sets.plan_text = text;
    }
    this.touch(questId, sets);
    this.event(questId, state === "asking" ? "plan_questions" : "plan_ready", text);
  }

  resumePlan(questId: string, state: PlanState, input: string | null, detail: string): void {
    const q = this.store.mustQuest(questId);
    const waited = q.wait_since === null ? 0 : Date.now() - q.wait_since;
    const sets: Record<string, string | number | null> = {
      plan_state: state,
      plan_input: input,
      wait_since: null,
      activity: "idle",
    };
    if (q.started_at !== null) sets.started_at = q.started_at + waited;
    if (state === "revising") sets.revision_rounds = q.revision_rounds + 1;
    this.touch(questId, sets);
    this.event(questId, RESUME_EVENT[state] ?? "plan_approved", detail);
  }

  setPlan(questId: string, text: string): void {
    this.touch(questId, { plan_text: text });
  }

  setSession(questId: string, sessionId: string): void {
    this.touch(questId, { session_id: sessionId });
  }

  rename(questId: string, slug: string): boolean {
    const q = this.store.quest(questId);
    if (!q || q.pushed) return false;
    const clean = slug
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24);
    if (!clean) return false;
    this.touch(questId, { slug: clean, branch: `arise/${clean}` });
    return true;
  }

  markPushed(questId: string): void {
    this.touch(questId, { pushed: 1 });
  }

  bumpFixLoop(questId: string): number {
    const q = this.store.mustQuest(questId);
    this.touch(questId, { fix_loops: q.fix_loops + 1 });
    return q.fix_loops + 1;
  }

  needsHuman(questId: string, reason: string): void {
    this.touch(questId, { needs_human: 1, needs_human_reason: reason, activity: "blocked" });
    this.event(questId, "penalty_zone", reason);
  }

  resolveHuman(questId: string): void {
    this.touch(questId, { needs_human: 0, needs_human_reason: null, activity: "idle" });
    this.event(questId, "re_arise", "human resolved");
  }

  terminate(questId: string, reason: string): void {
    this.touch(questId, { terminated: 1, stage: "failed", activity: "exited" });
    this.event(questId, "terminated", reason);
  }

  markMerged(questId: string): void {
    this.touch(questId, { merged: 1, stage: "done", activity: "exited" });
    this.event(questId, "cleared", "quest cleared");
  }

  recordCost(questId: string, agent: string, usd: number, tokens: number, meta: CostMeta = {}): void {
    this.store.db
      .prepare("INSERT INTO costs(id, quest_id, agent, usd, tokens, created_at, model, step, session_id) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(this.store.id(), questId, agent, usd, tokens, Date.now(), meta.model, meta.step, meta.sessionId);
  }

  recordVerify(questId: string, ok: boolean, summary: string): void {
    this.store.db
      .prepare("INSERT INTO verify_runs(id, quest_id, ok, summary, created_at) VALUES (?,?,?,?,?)")
      .run(this.store.id(), questId, ok ? 1 : 0, summary, Date.now());
    this.event(questId, ok ? "verify_pass" : "verify_fail", summary);
  }

  recordPr(questId: string, s: PrSnapshot): void {
    const prev = this.store.pr(questId);
    this.store.db
      .prepare(
        `INSERT INTO prs(quest_id, number, url, draft, ci_state, changes_requested, conflict, approved, review_pending, head_sha, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(quest_id) DO UPDATE SET number=excluded.number, url=excluded.url, draft=excluded.draft, ci_state=excluded.ci_state,
           changes_requested=excluded.changes_requested, conflict=excluded.conflict, approved=excluded.approved,
           review_pending=excluded.review_pending, head_sha=excluded.head_sha, updated_at=excluded.updated_at`,
      )
      .run(
        questId,
        s.number,
        s.url,
        Number(s.draft),
        s.ciState,
        Number(s.changesRequested),
        Number(s.conflict),
        Number(s.approved),
        Number(s.reviewPending),
        s.headSha,
        Date.now(),
      );
    if (prev?.ci_state !== s.ciState) this.event(questId, "ci", s.ciState);
    if (s.ciState === "failure") this.nudge(questId, this.targets.ci, `CI failed on ${s.headSha}. Fix it and push.`, `ci:${s.headSha}`);
    if (s.changesRequested)
      this.nudge(questId, this.targets.review, `Changes requested on PR #${s.number}. Address review comments.`, `review:${s.headSha}`);
    if (s.conflict)
      this.nudge(questId, this.targets.review, `PR #${s.number} has merge conflicts with base. Resolve.`, `conflict:${s.headSha}`);
    if (s.merged) this.markMerged(questId);
  }

  nudge(questId: string, target: string, body: string, key: string): boolean {
    const r = this.store.db
      .prepare("INSERT OR IGNORE INTO messages(id, quest_id, target, body, idem_key, created_at) VALUES (?,?,?,?,?,?)")
      .run(this.store.id(), questId, target, body, `${questId}:${key}`, Date.now());
    if (r.changes === 1) {
      this.nudgeListeners.forEach((fn) => fn({ questId, target, body }));
      return true;
    }
    return false;
  }

  drainMessages(questId: string, target: string): string | null {
    const msgs = this.store.pendingMessages(questId, target);
    if (!msgs.length) return null;
    const mark = this.store.db.prepare("UPDATE messages SET status = 'delivered' WHERE id = ?");
    msgs.forEach((m) => mark.run(m.id));
    return msgs.map((m) => `- ${m.body}`).join("\n");
  }
}

export function factsOf(q: QuestRow, pr?: PrRow, steps?: StepFacts): QuestFacts {
  return {
    ...steps,
    terminated: Boolean(q.terminated),
    merged: Boolean(q.merged),
    needsHuman: Boolean(q.needs_human),
    planWait: PLAN_WAIT[q.plan_state],
    activity: q.activity as Activity,
    pr: pr
      ? {
          draft: Boolean(pr.draft),
          ciState: pr.ci_state,
          changesRequested: Boolean(pr.changes_requested),
          conflict: Boolean(pr.conflict),
          approved: Boolean(pr.approved),
          reviewPending: Boolean(pr.review_pending),
        }
      : undefined,
  };
}

export function displayOf(store: Store, questId: string, steps?: StepFacts): DisplayStatus {
  const q = store.mustQuest(questId);
  return deriveStatus(factsOf(q, store.pr(questId), steps));
}

export function laneFor(store: Store, questId: string, steps?: StepFacts) {
  return laneOf(displayOf(store, questId, steps));
}
