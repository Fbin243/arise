import type { Lifecycle } from "../lifecycle.js";
import { dependentsOf } from "../engine/graph.js";
import type { Pipeline } from "../pipeline.js";
import type { Step } from "../registry/schemas.js";
import type { Store } from "../store.js";
import type { ContinueOpts } from "./continue.js";
import { PAUSE_KEY } from "./policy.js";
import { COUNTER_PREFIXES } from "../engine/settle.js";

export interface ControlDeps {
  store: Store;
  life: Lifecycle;
  pipeline: Pipeline;
  busy: (questId: string) => boolean;
  resume: (questId: string, opts: ContinueOpts) => void;
}

export class QuestControls {
  constructor(private readonly d: ControlDeps) {}

  private open(questId: string, stepId?: string): Step | undefined {
    const q = this.d.store.mustQuest(questId);
    if (q.terminated || q.completed) throw new Error("quest is already finished");
    if (this.d.busy(questId)) throw new Error("quest is running a step; interrupt it first");
    if (stepId === undefined) return undefined;
    const step = this.d.pipeline.definition(questId).steps.find((s) => s.id === stepId);
    if (step === undefined) throw new Error(`unknown step ${stepId}`);
    return step;
  }

  private release(questId: string, stepIds: string[]): void {
    const { store, life, pipeline } = this.d;
    if (store.mustQuest(questId).needs_human) life.resolveHuman(questId);
    for (const id of stepIds) {
      pipeline.engineDeps.polls.drop(questId, id);
      for (const p of COUNTER_PREFIXES) store.removeFact(questId, `${p}${id}`);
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
    this.d.store.setStep(questId, stepId, "success", `skipped: ${note}`);
    this.d.store.removeFact(questId, PAUSE_KEY);
    this.d.life.event(questId, "skip", `${stepId}: ${note}`);
    this.d.resume(questId, {});
  }

  gotoStep(questId: string, stepId: string, text?: string): void {
    this.open(questId, stepId);
    const def = this.d.pipeline.definition(questId);
    this.release(questId, dependentsOf(def, stepId));
    this.d.life.event(questId, "goto", text === undefined || text.trim() === "" ? stepId : `${stepId}: ${text.trim()}`);
    this.d.resume(questId, { goto: stepId, ...(text === undefined ? {} : { text }) });
  }

  editFacts(questId: string, facts: Record<string, unknown>, replace = false): string[] {
    const { store, life } = this.d;
    store.mustQuest(questId);
    const before = store.facts(questId);
    const changed: string[] = [];
    for (const [key, value] of Object.entries(facts)) {
      if (value === null) {
        if (key in before) {
          store.removeFact(questId, key);
          changed.push(`-${key}`);
        }
        continue;
      }
      if (JSON.stringify(before[key]) === JSON.stringify(value)) continue;
      store.setFact(questId, key, value);
      changed.push(key in before ? key : `+${key}`);
    }
    if (replace) {
      for (const key of Object.keys(before)) {
        if (key in facts) continue;
        store.removeFact(questId, key);
        changed.push(`-${key}`);
      }
    }
    if (changed.length > 0) life.event(questId, "facts_edit", changed.join(", "));
    return changed;
  }

  interrupt(questId: string, reason = "interrupted by hand"): boolean {
    this.d.store.mustQuest(questId);
    return this.d.pipeline.interrupt(questId, reason) > 0;
  }
}
