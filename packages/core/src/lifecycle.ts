import type { StatusHint } from "@arise/sdk/plugin";
import { StepMachine } from "./fsm/apply.js";
import { parsePause } from "./recovery/policy.js";
import { type Activity, type Display, type QuestFacts, deriveDisplay, parseHint } from "./derive.js";
import type { StepFacts } from "./step-facts.js";
import type { Store } from "./store/index.js";
import type { QuestPatch, QuestRow } from "./store/quests.js";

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
  readonly machine: StepMachine;

  constructor(private readonly store: Store) {
    this.machine = new StepMachine(store, {
      timeline: (questId, kind, detail) => this.event(questId, kind, detail),
      pauseClock: (questId) => this.pauseClock(questId),
    });
  }

  createQuest(repoId: string, prompt: string, pipeline: string, extra: { facts?: Record<string, unknown>; parent?: string } = {}): string {
    const id = this.store.id();
    const title = titleOf(prompt);
    this.store.withTx(() => {
      this.store.quests.insert({ id, repoId, title, prompt, branch: `arise/${id.slice(0, 8)}`, pipeline, at: Date.now() });
      for (const [key, value] of Object.entries(extra.facts ?? {})) this.store.facts.set(id, key, value);
      if (extra.parent !== undefined) this.store.links.add(extra.parent, id, "spawn");
      this.event(id, "queued", title);
    });
    return id;
  }

  event(questId: string, kind: string, detail: string): void {
    this.store.questEvents.add(questId, kind, detail);
  }

  private touch(questId: string, sets: QuestPatch): void {
    this.store.quests.patch(questId, { ...sets, updated_at: Date.now() });
  }

  setStage(questId: string, stage: Stage): void {
    const sets: QuestPatch = { stage };
    const q = this.store.quests.must(questId);
    if (q.started_at === null) sets.started_at = Date.now();
    this.store.withTx(() => {
      this.touch(questId, sets);
      this.event(questId, "stage", stage);
    });
  }

  setActivity(questId: string, activity: Activity): void {
    this.touch(questId, { activity });
  }

  setWorkspace(questId: string, worktree: string, sessionId?: string): void {
    this.touch(questId, { worktree, ...(sessionId ? { session_id: sessionId } : {}) });
  }

  switchWorktree(questId: string, worktree: string, branch: string): void {
    const q = this.store.quests.must(questId);
    this.store.withTx(() => {
      this.touch(questId, { worktree, branch, session_id: null });
      this.store.stepState.clearSessions(questId);
      this.event(questId, "worktree_switched", `${q.worktree ?? "none"} -> ${worktree}`);
    });
  }

  switchRepo(questId: string, repoId: string, worktree: string): void {
    const q = this.store.quests.must(questId);
    this.store.withTx(() => {
      this.touch(questId, { repo_id: repoId, worktree, session_id: null });
      this.store.stepState.clearSessions(questId);
      this.event(questId, "repo_switched", `${q.repo_id ?? "none"} -> ${repoId}`);
    });
  }

  pauseClock(questId: string): void {
    this.touch(questId, { wait_since: Date.now(), activity: "waiting_input" });
  }

  resumeClock(questId: string): void {
    const q = this.store.quests.must(questId);
    const waited = q.wait_since === null ? 0 : Date.now() - q.wait_since;
    const sets: QuestPatch = { wait_since: null, activity: "idle" };
    if (q.started_at !== null) sets.started_at = q.started_at + waited;
    this.touch(questId, sets);
  }

  setSession(questId: string, sessionId: string): void {
    this.touch(questId, { session_id: sessionId });
  }

  rename(questId: string, slug: string): boolean {
    const q = this.store.quests.get(questId);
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
    const q = this.store.quests.must(questId);
    this.touch(questId, { fix_loops: q.fix_loops + 1 });
    return q.fix_loops + 1;
  }

  needsHuman(questId: string, reason: string): void {
    this.store.withTx(() => {
      this.touch(questId, { needs_human: 1, needs_human_reason: reason, activity: "blocked" });
      this.event(questId, "penalty_zone", reason);
    });
  }

  resolveHuman(questId: string): void {
    this.store.withTx(() => {
      this.touch(questId, { needs_human: 0, needs_human_reason: null, activity: "idle" });
      this.event(questId, "re_arise", "human resolved");
    });
  }

  terminate(questId: string, reason: string): void {
    this.store.withTx(() => {
      for (const [stepId, state] of this.machine.states(questId)) {
        if (state === "running") this.machine.step(questId, stepId, { type: "cancel", reason });
      }
      this.touch(questId, { terminated: 1, stage: "failed", activity: "exited" });
      this.event(questId, "terminated", reason);
    });
  }

  complete(questId: string): void {
    this.store.withTx(() => {
      this.touch(questId, { completed: 1, stage: "done", activity: "exited" });
      this.event(questId, "cleared", "quest cleared");
    });
  }

  recordCost(questId: string, entry: { agent: string; usd: number; tokens: number } & CostMeta): void {
    this.store.costs.add({
      questId,
      agent: entry.agent,
      usd: entry.usd,
      tokens: entry.tokens,
      ...(entry.model === undefined ? {} : { model: entry.model }),
      ...(entry.step === undefined ? {} : { step: entry.step }),
      ...(entry.sessionId === undefined ? {} : { sessionId: entry.sessionId }),
    });
  }
}

function hintFacts(hint: unknown): { hint?: StatusHint } {
  const parsed = parseHint(hint);
  return parsed === undefined ? {} : { hint: parsed };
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
    ...hintFacts(hint),
  };
}

export function displayOf(store: Store, questId: string, steps?: StepFacts): Display {
  const q = store.quests.must(questId);
  return deriveDisplay(factsOf(q, store.stepState.hint(questId), steps, store.stepState.pause(questId)));
}
