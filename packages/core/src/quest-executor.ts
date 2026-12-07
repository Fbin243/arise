import { type StepInput, type StepSignal, outcome } from "@arise/sdk/plugin";
import { ActionRegistry } from "./actions/registry.js";
import { EventBus } from "./bus.js";
import type { AriseConfig } from "./config.js";
import type { EngineDeps, WatchBind } from "./exec/deps.js";
import { dependentsOf } from "./exec/graph.js";
import { bail, block } from "./exec/human.js";
import { runAction, signalAction } from "./exec/run-action.js";
import { type Inputs, settle } from "./exec/settle.js";
import type { QuestExecutorDeps } from "./exec/executor-deps.js";
import { type SignalOutcome, applySignal } from "./exec/signal-flow.js";
import {
  assumeAncestors,
  beginSteps,
  settleBatch,
  isStopped,
  readySteps,
  resetSteps,
  statesOf,
  skippedByWhen,
  waitExpired,
  waitingSteps,
  wokenSteps,
  restoreInputs,
} from "./exec/step-batch.js";
import { observeStep } from "./exec/step-observe.js";
import { StepRuns } from "./exec/step-runs.js";
import { startWaitWatch } from "./exec/wait-binding.js";
import { ConfigError, messageOf } from "./fsm/errors.js";
import { allSettled } from "./fsm/quest.js";
import type { StepResult } from "./fsm/types.js";
import { type ContinueOpts, type ContinuePlan, planContinue } from "./recovery/continue.js";
import { GuardSet, guardedRun } from "./recovery/guard.js";
import { toStepError } from "./recovery/classify.js";
import { ChannelRegistry } from "./exec/channels.js";
import { hasCompensation, runCompensation } from "./exec/compensate.js";
import { disposeWorkdir, startWorkdir } from "./exec/workspace-setup.js";
import { type Registries, standardLayers } from "./registry/load.js";
import type { PipelineDef, Step } from "./registry/schemas/pipeline.js";
import { loadRegistries } from "./registry/validate.js";
import { required } from "./required.js";
import { Telemetry } from "./telemetry/telemetry.js";
import { abortSession, runtimeScope } from "./runtime/sessions.js";
import { type ContinuationInput, continueAgent, pendingConversations } from "./exec/agent-continuation.js";

const NO_WATCHES: WatchBind = { ensure: () => undefined, drop: () => undefined };

export class QuestExecutor {
  private d: EngineDeps;
  private readonly advancing = new Set<string>();
  private readonly dirty = new Set<string>();
  private readonly guards = new GuardSet();
  private readonly epochs = new Map<string, number>();
  private readonly tickMs: number;

  constructor(deps: QuestExecutorDeps) {
    const r = deps.registries ?? loadRegistries(standardLayers(null, null), deps.config.agents);
    const {
      registries: _,
      actions,
      bus,
      watches,
      env,
      home,
      random,
      watchdogTickMs,
      channelSet,
      runtimeRegistry,
      telemetry,
      ...rest
    } = deps;
    this.tickMs = watchdogTickMs ?? 2000;
    this.d = {
      ...rest,
      ...r,
      actions: actions ?? new ActionRegistry(),
      runs: new StepRuns(),
      bus: bus ?? new EventBus(deps.store),
      watches: watches ?? NO_WATCHES,
      env: env ?? (() => undefined),
      home: home ?? null,
      random: random ?? Math.random,
      channelSet: channelSet ?? new ChannelRegistry(),
      runtimeRegistry: required(runtimeRegistry, "runtime registry"),
      telemetry: telemetry ?? Telemetry.silent(),
    };
  }

  reload(config: AriseConfig, registries: Registries, actions?: ActionRegistry): void {
    this.d = { ...this.d, ...registries, config, ...(actions === undefined ? {} : { actions }) };
  }

  get engineDeps(): EngineDeps {
    return this.d;
  }

  get actions(): ActionRegistry {
    return this.d.actions;
  }

  hasPipeline(questId: string): boolean {
    return this.d.pipelines.get(this.d.store.quests.must(questId).pipeline)?.enabled === true;
  }

  definition(questId: string): PipelineDef {
    const id = this.d.store.quests.must(questId).pipeline;
    const e = this.d.pipelines.get(id);
    if (!e?.enabled) throw new ConfigError(`unknown pipeline ${id}`);
    return e.value;
  }

  get registries(): Registries {
    const { agents, skills, tools, mcps, pipelines, cron, webhooks, channels, triggers, watchers } = this.d;
    return { agents, skills, tools, mcps, pipelines, cron, webhooks, channels, triggers, watchers };
  }

  async run(questId: string, mode: "fresh" | "continue" = "fresh", opts: ContinueOpts = {}): Promise<void> {
    const { life } = this.d;
    try {
      const def = this.definition(questId);
      const first = required(def.steps[0], "step");
      if (mode === "fresh") life.setStage(questId, first.stage ?? first.id);
      const workdir = startWorkdir(this.d, questId, def);
      if (workdir.kind === "repo") {
        const opened = await workdir.opened;
        life.setWorkspace(questId, opened.dir, { ref: opened.ref });
      } else if (workdir.kind === "scratch") {
        await this.d.ports.workdir.ensure(workdir.dir);
        life.setWorkspace(questId, workdir.dir);
      }
      life.machine.setRerun(questId, false);
      if (mode === "fresh") {
        life.machine.restart(
          questId,
          def.steps.map((s) => s.id),
        );
        await this.loop(questId, def, emptyPlan());
        return;
      }
      const epoch = this.epochOf(questId);
      await this.loop(questId, def, planContinue(this.d, questId, def, opts));
      if (epoch === this.epochOf(questId) && !isStopped(this.d, questId) && waitingSteps(this.d, questId, def).length > 0)
        await this.advance(questId);
    } catch (e) {
      await block(this.d, questId, `error: ${messageOf(e)}`);
    }
  }

  interrupt(questId: string, reason: string): number {
    return this.guards.force(questId, reason);
  }

  converse(questId: string, input: ContinuationInput) {
    return continueAgent(this.d, questId, { ...input, onInterrupt: (cancel) => this.guards.add(questId, cancel) });
  }

  preempt(questId: string, reason: string): number {
    this.epochs.set(questId, this.epochOf(questId) + 1);
    return this.guards.force(questId, reason);
  }

  async steer(questId: string, text: string): Promise<number> {
    const turns = this.d.runs.active(questId).flatMap((run) => [...run.turns]);
    const scope = runtimeScope(this.d);
    for (const turn of turns) turn.steers.push(text);
    const sessions = [...new Set(turns.flatMap((turn) => (turn.session === undefined ? [] : [turn.session])))];
    const aborts = await Promise.allSettled(sessions.map((id) => abortSession(scope, id)));
    for (const a of aborts) if (a.status === "rejected") this.d.life.event(questId, "runtime.abort", messageOf(a.reason));
    return turns.length;
  }

  private epochOf(questId: string): number {
    return this.epochs.get(questId) ?? 0;
  }

  guarded(questId: string): boolean {
    return this.guards.active(questId);
  }

  async resume(questId: string, text: string): Promise<void> {
    const { life } = this.d;
    try {
      life.resolveHuman(questId);
      life.event(questId, "user_guidance", text);
      const def = this.definition(questId);
      const start = def.steps.find((s) => s.resume);
      if (!start) throw new ConfigError(`pipeline ${def.id} has no resume step`);
      assumeAncestors(this.d, questId, def, start.id);
      resetSteps(this.d, questId, dependentsOf(def, start.id), "guidance");
      await this.loop(questId, def, { ...emptyPlan(), inputs: new Map([[start.id, { prompt: `User guidance: ${text}` }]]) });
    } catch (e) {
      await block(this.d, questId, `error: ${messageOf(e)}`);
    }
  }

  async advance(questId: string): Promise<void> {
    if (this.advancing.has(questId)) {
      this.dirty.add(questId);
      return;
    }
    this.advancing.add(questId);
    try {
      do {
        this.dirty.delete(questId);
        await this.advanceOnce(questId);
      } while (this.dirty.has(questId));
    } finally {
      this.advancing.delete(questId);
    }
  }

  private async advanceOnce(questId: string): Promise<void> {
    const { store } = this.d;
    const q = store.quests.get(questId);
    if (!q || q.completed || q.terminated || q.needs_human || store.stepState.pause(questId) !== undefined) return;
    try {
      const def = this.definition(questId);
      const waiting = waitingSteps(this.d, questId, def);
      const woken = wokenSteps(this.d, questId, def);
      if (!waiting.length && !woken.size && store.stepState.mark(questId, "@quest", "wait_ready") !== true) return;
      const inputs: Inputs = new Map();
      for (const step of waiting) {
        if (!(await this.resumeWaiting(questId, def, step, inputs))) return;
      }
      await this.loop(questId, def, { ...emptyPlan(), inputs, resumed: woken });
    } catch (e) {
      await block(this.d, questId, `error: ${messageOf(e)}`);
    }
  }

  private async resumeWaiting(questId: string, def: PipelineDef, step: Step, inputs: Inputs): Promise<boolean> {
    const { store } = this.d;
    const binding = store.waits.forStep(questId, step.id);
    if (step.uses === "wait" && binding !== undefined && !waitExpired(this.d, questId, step)) {
      if (store.watches.byKey(`quest:${questId}:${step.id}`) === undefined) await startWaitWatch(this.d, binding);
      return true;
    }
    const epoch = this.epochOf(questId);
    const result = waitExpired(this.d, questId, step)
      ? outcome("timeout", `waited longer than ${String(step.maxWaitMin)} min`)
      : await this.exec(questId, def, { step, input: undefined, entering: false });
    if (epoch !== this.epochOf(questId)) return false;
    return settle({ d: this.d, questId, def, step, inputs }, result);
  }

  compensates(questId: string): boolean {
    const entry = this.d.pipelines.get(this.d.store.quests.must(questId).pipeline);
    return entry !== undefined && hasCompensation(entry.value);
  }

  async compensate(questId: string): Promise<void> {
    const def = this.definition(questId);
    await runCompensation(this.d, { questId, def }, (step) => this.exec(questId, def, { step, input: undefined, entering: true }, false));
  }

  private exec(questId: string, def: PipelineDef, call: StepCall, budget = true): Promise<StepResult> {
    const { step, input, entering } = call;
    return observeStep(this.d, { questId, stepId: step.id, uses: step.uses }, async () => {
      try {
        return await guardedRun({
          d: this.d,
          questId,
          step,
          guards: this.guards,
          tickMs: this.tickMs,
          budget,
          run: () => runAction({ d: this.d, questId, step, def, input, entering }),
        });
      } catch (e) {
        return { kind: "error", error: toStepError(e) };
      }
    });
  }

  hasWaiting(questId: string): boolean {
    return waitingSteps(this.d, questId, this.definition(questId)).length > 0;
  }

  async signal(questId: string, signal: StepSignal): Promise<SignalOutcome> {
    if (pendingConversations(this.d.store, questId)) return { ok: false, error: "agent conversation is pending", rerun: false };
    const def = this.definition(questId);
    const states = statesOf(this.d, questId);
    let error: string | undefined;
    for (const step of def.steps) {
      const state = states.get(step.id);
      if (state !== "needs_human" && state !== "waiting") continue;
      const res = await signalAction({ d: this.d, questId, step, def }, signal);
      if (res === undefined) continue;
      if (!res.handled) {
        error = res.error ?? error;
        continue;
      }
      return applySignal(this.d, { questId, def, step }, res, (plan) => this.loop(questId, def, plan));
    }
    return { ok: false, error: error ?? "nothing is waiting for that", rerun: false };
  }

  private async loop(questId: string, def: PipelineDef, plan: ContinuePlan): Promise<void> {
    restoreInputs(this.d, questId, def, plan.inputs);
    this.d.store.stepState.setMark(questId, "@quest", "wait_ready", null);
    const run: LoopRun = { def, plan, epoch: this.epochOf(questId) };
    let first = true;
    while (await this.round(questId, run, first)) first = false;
  }

  private async round(questId: string, run: LoopRun, first: boolean): Promise<boolean> {
    const { def, plan } = run;
    if (run.epoch !== this.epochOf(questId) || isStopped(this.d, questId)) return false;
    if (pendingConversations(this.d.store, questId)) {
      this.d.store.stepState.setMark(questId, "@quest", "chat.yielded", true);
      return false;
    }
    if (!first && (await bail(this.d, questId))) return false;
    const batch = readySteps(this.d, questId, def);
    const lead = batch[0];
    if (!lead) {
      await this.finishIfDone(questId, def);
      return false;
    }
    const skipped = skippedByWhen(this.d, { questId, def }, batch, plan);
    if (skipped.length > 0) {
      for (const step of skipped) this.d.life.machine.step(questId, step.id, { type: "skip", reason: "when is false" });
      return true;
    }
    this.d.life.setStage(questId, lead.stage ?? lead.id);
    return await this.runBatch(questId, run, batch);
  }

  private async runBatch(questId: string, run: LoopRun, batch: Step[]): Promise<boolean> {
    const { def, plan } = run;
    const { inputs, force, resumed } = plan;
    beginSteps(this.d, questId, batch);
    const outs = await Promise.all(
      batch.map((step) => {
        const input = inputs.get(step.id);
        this.d.store.stepState.setMark(questId, step.id, "next_input", null);
        inputs.delete(step.id);
        force.delete(step.id);
        const entering = !resumed.delete(step.id);
        return this.exec(questId, def, { step, input, entering });
      }),
    );
    if (run.epoch !== this.epochOf(questId)) return false;
    return await settleBatch(this.d, { questId, def }, { batch, outs }, inputs);
  }

  private async finishIfDone(questId: string, def: PipelineDef): Promise<void> {
    const states = statesOf(this.d, questId);
    if (!allSettled(def.steps.map((s) => states.get(s.id) ?? "pending"))) return;
    this.d.life.complete(questId);
    await disposeWorkdir(this.d, questId);
  }

  dispose(questId: string): Promise<void> {
    return disposeWorkdir(this.d, questId);
  }
}

interface LoopRun {
  def: PipelineDef;
  plan: ContinuePlan;
  epoch: number;
}

interface StepCall {
  step: Step;
  input: StepInput | undefined;
  entering: boolean;
}

function emptyPlan(): ContinuePlan {
  return { inputs: new Map(), force: new Set(), resumed: new Set() };
}
