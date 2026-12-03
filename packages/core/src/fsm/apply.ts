import type { PauseInfo } from "../recovery/policy.js";
import type { Store } from "../store/index.js";
import { OutputFiles, outputSummary } from "../output-files.js";
import { stopChildren } from "./children.js";
import { forgetsChildren, transition } from "./transition.js";
import type { DeferredEffect, Effect, StepEvent, StepState, TransitionCtx } from "./types.js";

export interface MachineHooks {
  timeline(questId: string, kind: string, detail: string): void;
  pauseClock(questId: string): void;
}

export interface Applied {
  from: StepState;
  to: StepState;
  deferred: DeferredEffect[];
}

export class InvalidTransition extends Error {
  constructor(
    readonly stepId: string,
    reason: string,
  ) {
    super(`step ${stepId}: ${reason}`);
    this.name = "InvalidTransition";
  }
}

export function plainCtx(stepId: string, now: number = Date.now()): TransitionCtx {
  return {
    stepId,
    now,
    emit: undefined,
    rules: { fail: false, revise: false, timeout: false },
    retry: { attempts: 0, max: 0, delayMs: 0 },
    quota: { count: 0, max: 0, cooldownMin: 0 },
    resume: { count: 0 },
  };
}

export function eventLabel(event: StepEvent): string {
  switch (event.type) {
    case "outcome":
      return `outcome:${event.kind}`;
    case "failure":
      return `failure:${event.error.kind}`;
    case "decided":
      return `decided:${event.verdict}`;
    case "reset":
      return `reset:${event.cause}`;
    default:
      return event.type;
  }
}

function isDeferred(effect: Effect): effect is DeferredEffect {
  return effect.type === "dropPoll" || effect.type === "notify" || effect.type === "block" || effect.type === "route";
}

export class StepMachine {
  constructor(
    private readonly store: Store,
    private readonly hooks: MachineHooks,
    private readonly outputs = new OutputFiles(null),
  ) {}

  state(questId: string, stepId: string): StepState {
    return this.store.stepState.state(questId, stepId);
  }

  states(questId: string): Map<string, StepState> {
    return this.store.stepState.states(questId);
  }

  step(questId: string, stepId: string, event: StepEvent, ctx: TransitionCtx = plainCtx(stepId)): Applied {
    const from = this.state(questId, stepId);
    const result = transition(from, event, ctx);
    if (!result.ok) throw new InvalidTransition(stepId, result.reason);
    const deferred: DeferredEffect[] = [];
    this.store.withTx(() => {
      this.store.stepState.setState(questId, stepId, result.state);
      if (result.state !== "waiting" && from === "waiting") this.clearWait(questId, stepId);
      if (forgetsChildren(from, event, result.state)) stopChildren(this.store, questId, stepId, ctx.now);
      this.store.transitions.add({ questId, stepId, from, to: result.state, event: eventLabel(event), at: ctx.now });
      for (const effect of result.effects) {
        if (isDeferred(effect)) deferred.push(effect);
        else this.run(questId, stepId, effect);
      }
    });
    return { from, to: result.state, deferred };
  }

  private run(questId: string, stepId: string, effect: Effect): void {
    const { store, hooks } = this;
    switch (effect.type) {
      case "project":
        store.steps.project(questId, stepId, effect.status, this.outputs.project(questId, effect.detail));
        return;
      case "counter":
        store.stepState.setCounter(questId, stepId, effect.kind, effect.value);
        return;
      case "clearCounters":
        store.stepState.clearCounters(questId, stepId);
        return;
      case "setPause":
        store.stepState.setPause(questId, effect.pause);
        return;
      case "pauseClock":
        hooks.pauseClock(questId);
        return;
      case "timeline":
        hooks.timeline(questId, effect.kind, outputSummary(effect.detail));
        return;
      case "rerun":
        store.stepState.setRerun(questId, effect.on);
        return;
      case "schedule":
        store.jobs.enqueue({
          kind: effect.kind,
          payload: { questId, stepId },
          runAt: effect.runAt,
          dedupeKey: effect.dedupeKey ?? `${effect.kind}:${questId}:${stepId}`,
        });
        return;
      case "dropPoll":
      case "notify":
      case "block":
      case "route":
        return;
    }
  }

  private clearWait(questId: string, stepId: string): void {
    this.store.waits.dropStep(questId, stepId);
    const watch = this.store.watches.byKey(`quest:${questId}:${stepId}`);
    if (watch === undefined) return;
    this.store.watches.setStatus(watch.id, "stopped", "step left waiting", Date.now());
    this.store.jobs.removeByDedupe(`watch:${watch.id}`);
  }

  restart(questId: string, stepIds: string[]): void {
    this.clearPause(questId);
    this.store.stepState.clearAllCounters(questId);
    for (const id of stepIds) this.step(questId, id, { type: "reset", cause: "restart" });
  }

  setPause(questId: string, pause: PauseInfo): void {
    this.store.stepState.setPause(questId, pause);
  }

  clearPause(questId: string): void {
    this.store.stepState.clearPause(questId);
  }

  setRerun(questId: string, on: boolean): void {
    this.store.stepState.setRerun(questId, on);
  }

  bumpLoop(questId: string, stepId: string, outcome: string): number {
    return this.store.stepState.bumpLoop(questId, stepId, outcome);
  }
}
