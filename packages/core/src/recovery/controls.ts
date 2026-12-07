import type { Lifecycle } from "../lifecycle.js";
import { dependentsOf } from "../exec/graph.js";
import type { QuestExecutor } from "../quest-executor.js";
import type { Step } from "../registry/schemas/pipeline.js";
import type { Store } from "../store/index.js";
import { assertFactKeyAllowed } from "../store/reserved-keys.js";
import type { ContinueOpts } from "./continue.js";
import { type PauseInfo, parsePause } from "./policy.js";
import { pendingConversations } from "../exec/agent-continuation.js";

export interface ControlDeps {
  store: Store;
  life: Lifecycle;
  pipeline: QuestExecutor;
  busy: (questId: string) => boolean;
  resume: (questId: string, opts: ContinueOpts) => void;
}

export class StepOpenError extends Error {
  constructor(
    readonly kind: "unknown_step" | "state_conflict",
    message: string,
  ) {
    super(message);
    this.name = "StepOpenError";
  }
}

export class QuestControls {
  constructor(private readonly d: ControlDeps) {}

  private open(questId: string, stepId?: string, preempt = false): Step | undefined {
    if (pendingConversations(this.d.store, questId)) {
      throw new StepOpenError("state_conflict", "agent conversation is pending; wait before reopening steps");
    }
    const q = this.d.store.quests.must(questId);
    if (q.terminated || q.completed) throw new StepOpenError("state_conflict", "quest is already finished");
    if (!preempt && this.d.busy(questId)) throw new StepOpenError("state_conflict", "quest is running a step; interrupt it first");
    if (stepId === undefined) return undefined;
    const step = this.d.pipeline.definition(questId).steps.find((s) => s.id === stepId);
    if (step === undefined) throw new StepOpenError("unknown_step", `unknown step ${stepId}`);
    return step;
  }

  private release(questId: string, stepIds: string[]): void {
    const { store, life, pipeline } = this.d;
    if (store.quests.must(questId).needs_human) life.resolveHuman(questId);
    for (const id of stepIds) {
      life.machine.step(questId, id, { type: "release" });
      pipeline.engineDeps.watches.drop(questId, id);
    }
  }

  retryStep(questId: string, stepId: string): void {
    this.open(questId, stepId);
    this.release(questId, [stepId]);
    this.d.life.event(questId, "retry_step", stepId);
    this.d.resume(questId, { reset: [stepId] });
  }

  skipStep(questId: string, stepId: string, reason: string): void {
    this.open(questId, stepId);
    this.release(questId, [stepId]);
    const note = reason.trim() === "" ? "skipped by hand" : reason.trim();
    this.d.life.machine.step(questId, stepId, { type: "skip", reason: note });
    this.d.life.machine.clearPause(questId);
    this.d.life.event(questId, "skip", `${stepId}: ${note}`);
    this.d.resume(questId, {});
  }

  gotoStep(questId: string, stepId: string, text?: string): void {
    this.open(questId, stepId, true);
    const def = this.d.pipeline.definition(questId);
    this.d.pipeline.preempt(questId, `jumped to step ${stepId}`);
    this.release(questId, dependentsOf(def, stepId));
    this.d.life.event(questId, "goto", text === undefined || text.trim() === "" ? stepId : `${stepId}: ${text.trim()}`);
    this.d.resume(questId, { goto: stepId, ...(text === undefined ? {} : { text }) });
  }

  private applyFact(
    questId: string,
    [key, value]: [string, unknown],
    before: Record<string, unknown>,
    replace: boolean,
  ): string | undefined {
    const { store } = this.d;
    const existed = Object.hasOwn(before, key);
    if (!replace && value === null) {
      if (!existed) return undefined;
      store.facts.remove(questId, key);
      return `-${key}`;
    }
    if (JSON.stringify(before[key]) === JSON.stringify(value)) return undefined;
    store.facts.set(questId, key, value);
    return existed ? key : `+${key}`;
  }

  editFacts(questId: string, facts: Record<string, unknown>, replace = false): string[] {
    const { store, life } = this.d;
    return store.withTx(() => {
      store.quests.must(questId);
      for (const key of Object.keys(facts)) assertFactKeyAllowed(key);
      const before = store.facts.all(questId);
      const changed: string[] = [];
      for (const entry of Object.entries(facts)) {
        const mark = this.applyFact(questId, entry, before, replace);
        if (mark !== undefined) changed.push(mark);
      }
      const omitted = replace ? Object.keys(before).filter((key) => !Object.hasOwn(facts, key)) : [];
      for (const key of omitted) {
        store.facts.remove(questId, key);
        changed.push(`-${key}`);
      }
      if (changed.length > 0) life.event(questId, "facts_edit", changed.join(", "));
      return changed;
    });
  }

  pause(questId: string, note = "paused by hand"): void {
    const { store, life, pipeline } = this.d;
    const q = store.quests.must(questId);
    if (q.terminated || q.completed) throw new Error("quest is already finished");
    if (q.needs_human) throw new Error("quest is blocked; retry it instead");
    const before = parsePause(store.stepState.pause(questId));
    if (before?.reason === "manual") return;
    const running = [...life.machine.states(questId)].find(([, state]) => state === "running")?.[0];
    const pause: PauseInfo = {
      reason: "manual",
      step: running ?? before?.step ?? "",
      detail: note,
      until: null,
      at: Date.now(),
    };
    life.machine.setPause(questId, pause);
    if (q.wait_since === null) life.pauseClock(questId);
    life.event(questId, "paused", note);
    pipeline.interrupt(questId, note);
  }

  unpause(questId: string): void {
    const q = this.d.store.quests.must(questId);
    if (q.terminated || q.completed) throw new Error("quest is already finished");
    if (parsePause(this.d.store.stepState.pause(questId)) === undefined) throw new Error("quest is not paused");
    this.d.resume(questId, {});
  }

  interrupt(questId: string, reason = "interrupted by hand"): boolean {
    this.d.store.quests.must(questId);
    return this.d.pipeline.interrupt(questId, reason) > 0;
  }
}
