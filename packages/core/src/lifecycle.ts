import type { StatusHint } from "@arise/sdk/plugin";
import { StepMachine } from "./fsm/apply.js";
import { OutputFiles } from "./output-files.js";
import { JOB_CHILD_DONE, JOB_QUEST_CANCELLED } from "./jobs/kinds.js";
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

export const REPO_LABEL = "repo";

export interface QuestExtra {
  facts?: Record<string, unknown>;
  labels?: Record<string, string>;
  parent?: string;
  link?: string;
}

export function titleOf(prompt: string): string {
  const line = (prompt.split("\n").find((l) => l.trim() !== "") ?? "").trim().replace(/\s+/g, " ");
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export class Lifecycle {
  readonly machine: StepMachine;

  constructor(
    private readonly store: Store,
    readonly outputFiles = new OutputFiles(null),
  ) {
    this.machine = new StepMachine(
      store,
      {
        timeline: (questId, kind, detail) => this.event(questId, kind, detail),
        pauseClock: (questId) => this.pauseClock(questId),
      },
      outputFiles,
    );
  }

  createQuest(repoId: string | null, prompt: string, pipeline: string, extra: QuestExtra = {}): string {
    const id = this.store.id();
    const title = titleOf(prompt);
    this.store.withTx(() => {
      this.store.quests.insert({ id, repoId, title, prompt, pipeline, at: Date.now() });
      for (const [key, value] of Object.entries(extra.facts ?? {})) this.store.facts.set(id, key, value);
      for (const [key, value] of Object.entries(this.labelsOf(repoId, extra.labels))) this.store.labels.set(id, key, value);
      if (extra.parent !== undefined) this.store.links.add(extra.parent, id, extra.link ?? "spawn");
      this.event(id, "queued", title);
    });
    return id;
  }

  private labelsOf(repoId: string | null, labels: Record<string, string> = {}): Record<string, string> {
    const repo = repoId === null ? undefined : this.store.repos.get(repoId);
    return repo === undefined ? labels : { ...labels, [REPO_LABEL]: repo.name };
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

  setWorkspace(questId: string, workdir: string, opts: { ref?: string | null; sessionId?: string } = {}): void {
    this.touch(questId, {
      workdir,
      ...(opts.ref === undefined ? {} : { ref: opts.ref }),
      ...(opts.sessionId === undefined ? {} : { session_id: opts.sessionId }),
    });
  }

  switchWorkdir(questId: string, workdir: string, ref: string): void {
    const q = this.store.quests.must(questId);
    this.store.withTx(() => {
      this.touch(questId, { workdir, ref, session_id: null });
      this.store.stepState.clearSessions(questId);
      this.event(questId, "workdir_switched", `${q.workdir ?? "none"} -> ${workdir}`);
    });
  }

  switchRepo(questId: string, repoId: string, opened: { dir: string; ref: string }): void {
    const q = this.store.quests.must(questId);
    this.store.withTx(() => {
      this.touch(questId, { repo_id: repoId, workdir: opened.dir, ref: opened.ref, session_id: null });
      this.store.stepState.clearSessions(questId);
      const repo = this.store.repos.get(repoId);
      if (repo !== undefined) this.store.labels.set(questId, REPO_LABEL, repo.name);
      this.event(questId, "repo_switched", `${q.repo_id ?? "none"} -> ${repoId}`);
    });
  }

  pauseClock(questId: string): void {
    this.touch(questId, { wait_since: Date.now(), activity: "waiting_input" });
  }

  resumeClock(questId: string): void {
    const q = this.store.quests.must(questId);
    const now = Date.now();
    const blocked = q.needs_human === 1;
    const sets: QuestPatch = blocked ? { wait_since: now, activity: "blocked" } : { wait_since: null, activity: "idle" };
    if (q.started_at !== null && q.wait_since !== null) sets.started_at = q.started_at + now - q.wait_since;
    this.touch(questId, sets);
  }

  setSession(questId: string, sessionId: string): void {
    this.touch(questId, { session_id: sessionId });
  }

  rename(questId: string, slug: string): boolean {
    const q = this.store.quests.get(questId);
    if (!q || q.workdir !== null) return false;
    const clean = slug
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24);
    if (!clean) return false;
    this.touch(questId, { slug: clean });
    return true;
  }

  markPublished(questId: string): void {
    this.touch(questId, { published: 1 });
  }

  bumpFixLoop(questId: string): number {
    const q = this.store.quests.must(questId);
    this.touch(questId, { fix_loops: q.fix_loops + 1 });
    return q.fix_loops + 1;
  }

  needsHuman(questId: string, reason: string): void {
    this.store.withTx(() => {
      const q = this.store.quests.must(questId);
      const sets: QuestPatch = { needs_human: 1, needs_human_reason: reason, activity: "blocked" };
      if (q.wait_since === null) sets.wait_since = Date.now();
      this.touch(questId, sets);
      this.event(questId, "quest.blocked", reason);
      this.store.events.add({ name: "quest.blocked", payload: { quest: questId, reason }, source: "core" });
    });
  }

  resolveHuman(questId: string): void {
    this.store.withTx(() => {
      const q = this.store.quests.must(questId);
      const sets: QuestPatch = { needs_human: 0, needs_human_reason: null, activity: "idle" };
      const paused = parsePause(this.store.stepState.pause(questId)) !== undefined;
      if (q.wait_since !== null && !paused) {
        sets.wait_since = null;
        if (q.started_at !== null) sets.started_at = q.started_at + Date.now() - q.wait_since;
      }
      this.touch(questId, sets);
      this.event(questId, "quest.restarted", "human resolved");
      this.store.events.add({ name: "quest.restarted", payload: { quest: questId }, source: "core" });
    });
  }

  terminate(questId: string, reason: string): void {
    this.store.withTx(() => {
      for (const [stepId, state] of this.machine.states(questId)) {
        if (state === "running" || state === "waiting") this.machine.step(questId, stepId, { type: "cancel", reason });
      }
      this.touch(questId, { terminated: 1, stage: "failed", activity: "exited" });
      this.event(questId, "terminated", reason);
      this.store.jobs.enqueue({ kind: JOB_QUEST_CANCELLED, payload: { questId }, runAt: Date.now(), dedupeKey: `cancelled:${questId}` });
      this.wakeParents(questId);
    });
  }

  private wakeParents(questId: string): void {
    for (const parent of this.store.links.callParents(questId)) {
      this.store.jobs.enqueue({ kind: JOB_CHILD_DONE, payload: { questId: parent }, runAt: Date.now(), dedupeKey: `child-done:${parent}` });
    }
  }

  complete(questId: string): void {
    this.store.withTx(() => {
      this.touch(questId, { completed: 1, stage: "done", activity: "exited" });
      this.event(questId, "quest.completed", "quest done");
      const quest = this.store.quests.must(questId);
      this.store.events.add({
        name: "quest.completed",
        payload: { quest: questId, pipeline: quest.pipeline, labels: this.store.labels.all(questId) },
        source: "core",
      });
      this.wakeParents(questId);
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
