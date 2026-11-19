import { PAUSE_KEY, parsePause } from "./recovery/policy.js";
import { type Activity, type Display, type QuestFacts, deriveDisplay, parseHint } from "./derive.js";
import type { StepFacts } from "./step-facts.js";
import type { QuestRow, Store } from "./store.js";

export type Stage = string;

export interface CostMeta {
  model?: string;
  step?: string;
  sessionId?: string;
}

const TITLE_MAX = 72;

export function titleOf(prompt: string): string {
  const line = (prompt.split("\n").find((l) => l.trim() !== "") ?? "").trim().replace(/\s+/g, " ");
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export class Lifecycle {
  constructor(private readonly store: Store) {}

  createQuest(repoId: string, prompt: string, pipeline: string, facts: Record<string, unknown> = {}): string {
    const id = this.store.id();
    const now = Date.now();
    const title = titleOf(prompt);
    this.store.db
      .prepare("INSERT INTO quests(id, repo_id, title, prompt, branch, pipeline, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, repoId, title, prompt, `arise/${id.slice(0, 8)}`, pipeline, now, now);
    for (const [key, value] of Object.entries(facts)) this.store.setFact(id, key, value);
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
    if (q.started_at === null) sets.started_at = Date.now();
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
    this.touch(questId, { worktree, branch, session_id: null });
    this.store.removeFactsLike(questId, "session.");
    this.event(questId, "worktree_switched", `${q.worktree ?? "none"} -> ${worktree}`);
  }

  switchRepo(questId: string, repoId: string, worktree: string): void {
    const q = this.store.mustQuest(questId);
    this.touch(questId, { repo_id: repoId, worktree, session_id: null });
    this.store.removeFactsLike(questId, "session.");
    this.event(questId, "repo_switched", `${q.repo_id} -> ${repoId}`);
  }

  pauseClock(questId: string): void {
    this.touch(questId, { wait_since: Date.now(), activity: "waiting_input" });
  }

  resumeClock(questId: string): void {
    const q = this.store.mustQuest(questId);
    const waited = q.wait_since === null ? 0 : Date.now() - q.wait_since;
    const sets: Record<string, string | number | null> = { wait_since: null, activity: "idle" };
    if (q.started_at !== null) sets.started_at = q.started_at + waited;
    this.touch(questId, sets);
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
    this.touch(questId, { slug: clean, branch: `arise/${clean}-${questId.slice(0, 8)}` });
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
    for (const s of this.store.steps(questId)) if (s.status === "running") this.store.setStep(questId, s.step_id, "halted", reason);
    this.touch(questId, { terminated: 1, stage: "failed", activity: "exited" });
    this.event(questId, "terminated", reason);
  }

  complete(questId: string): void {
    this.touch(questId, { completed: 1, stage: "done", activity: "exited" });
    this.event(questId, "cleared", "quest cleared");
  }

  recordCost(questId: string, agent: string, usd: number, tokens: number, meta: CostMeta = {}): void {
    this.store.db
      .prepare("INSERT INTO costs(id, quest_id, agent, usd, tokens, created_at, model, step, session_id) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(this.store.id(), questId, agent, usd, tokens, Date.now(), meta.model, meta.step, meta.sessionId);
  }
}

export function factsOf(q: QuestRow, hint: unknown, steps?: StepFacts, pause?: unknown): QuestFacts {
  const paused = parsePause(pause);
  return {
    ...(paused === undefined ? {} : { pause: paused.reason }),
    ...steps,
    terminated: Boolean(q.terminated),
    completed: Boolean(q.completed),
    needsHuman: Boolean(q.needs_human),
    activity: q.activity as Activity,
    hint: parseHint(hint),
  };
}

export function displayOf(store: Store, questId: string, steps?: StepFacts): Display {
  const q = store.mustQuest(questId);
  return deriveDisplay(factsOf(q, store.fact(questId, "hint"), steps, store.fact(questId, PAUSE_KEY)));
}
