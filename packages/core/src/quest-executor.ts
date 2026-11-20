import { type SignalResult, type StepInput, type StepSignal, outcome } from "@arise/sdk";
import { EventBus } from "./bus.js";
import type { AriseConfig } from "./config.js";
import { type EngineDeps, type PollRegistry, QuestOps } from "./engine/context.js";
import { ancestorsOf, dependentsOf } from "./engine/graph.js";
import { KindRegistry } from "./engine/kind-registry.js";
import { type Inputs, type Settling, decide, settle } from "./engine/settle.js";
import { ConfigError, messageOf } from "./fsm/errors.js";
import { haltsExecution, isSettled, allSettled } from "./fsm/quest.js";
import type { StepResult, StepState } from "./fsm/types.js";
import { type ContinueOpts, planContinue } from "./recovery/continue.js";
import { GuardSet, guardedRun } from "./recovery/guard.js";
import { parsePause } from "./recovery/policy.js";
import { toStepError } from "./recovery/classify.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Ports } from "@arise/sdk";
import { type Registries, standardLayers } from "./registry/load.js";
import type { PipelineDef, Step } from "./registry/schemas.js";
import { loadRegistries } from "./registry/validate.js";
import { required } from "./required.js";
import type { Store } from "./store/index.js";

export interface QuestExecutorDeps {
  store: Store;
  life: Lifecycle;
  ports: Ports;
  config: AriseConfig;
  stopFileExists: () => boolean;
  registries?: Registries;
  kinds?: KindRegistry;
  bus?: EventBus;
  polls?: PollRegistry;
  env?: (name: string) => string | undefined;
  home?: string | null;
  random?: () => number;
  watchdogTickMs?: number;
  useRepo?: (path: string) => Promise<string>;
}

const NO_POLLS: PollRegistry = { ensure: () => undefined, drop: () => undefined };

export interface SignalOutcome {
  ok: boolean;
  error?: string;
  rerun: boolean;
}

export class QuestExecutor {
  private d: EngineDeps;
  private readonly advancing = new Set<string>();
  private readonly dirty = new Set<string>();
  private readonly guards = new GuardSet();
  private readonly tickMs: number;

  constructor(deps: QuestExecutorDeps) {
    const r = deps.registries ?? loadRegistries(standardLayers(null, null), deps.config.agents);
    const { registries: _, kinds, bus, polls, env, home, random, watchdogTickMs, ...rest } = deps;
    this.tickMs = watchdogTickMs ?? 2000;
    this.d = {
      ...rest,
      ...r,
      kinds: kinds ?? new KindRegistry(),
      bus: bus ?? new EventBus(deps.store),
      polls: polls ?? NO_POLLS,
      env: env ?? ((name) => process.env[name]),
      home: home ?? null,
      random: random ?? Math.random,
    };
  }

  reload(config: AriseConfig, registries: Registries, kinds?: KindRegistry): void {
    this.d = { ...this.d, ...registries, config, ...(kinds === undefined ? {} : { kinds }) };
  }

  get engineDeps(): EngineDeps {
    return this.d;
  }

  get kinds(): KindRegistry {
    return this.d.kinds;
  }

  definition(questId: string): PipelineDef {
    const id = this.d.store.quests.must(questId).pipeline;
    const e = this.d.pipelines.get(id);
    if (!e?.enabled) throw new ConfigError(`unknown pipeline ${id}`);
    return e.value;
  }

  get registries(): Registries {
    const { bots, skills, tools, mcps, pipelines, cron, webhooks, notifiers } = this.d;
    return { bots, skills, tools, mcps, pipelines, cron, webhooks, notifiers };
  }

  private states(questId: string): Map<string, StepState> {
    return this.d.life.machine.states(questId);
  }

  private reset(questId: string, ids: string[], cause: "guidance" | "rewind"): void {
    for (const id of ids) this.d.life.machine.step(questId, id, { type: "reset", cause });
  }

  private assumeAncestors(questId: string, def: PipelineDef, id: string): void {
    const states = this.states(questId);
    for (const a of ancestorsOf(def, id)) {
      if (!isSettled(states.get(a) ?? "pending")) this.d.life.machine.step(questId, a, { type: "assume" });
    }
  }

  async run(questId: string, mode: "fresh" | "continue" = "fresh", opts: ContinueOpts = {}): Promise<void> {
    const { store, life, ports, config } = this.d;
    const ops = new QuestOps(this.d, questId);
    try {
      const q = store.quests.must(questId);
      const def = this.definition(questId);
      const first = required(def.steps[0], "step");
      if (mode === "fresh") life.setStage(questId, first.stage ?? first.id);
      const repo = store.repos.must(q.repo_id);
      const dir = q.worktree ?? (await ports.workspace.create(repo.path, required(q.branch, "branch"), config.workspace.baseBranch));
      if (q.worktree === null) life.setWorkspace(questId, dir);
      life.machine.setRerun(questId, false);
      if (mode === "fresh") {
        life.machine.restart(
          questId,
          def.steps.map((s) => s.id),
        );
        await this.loop(ops, def, new Map());
        return;
      }
      const plan = planContinue(this.d, ops, def, opts);
      await this.loop(ops, def, plan.inputs, plan.force, plan.resumed);
      if (!this.stopped(ops) && this.waitingSteps(questId, def).length > 0) await this.advance(questId);
    } catch (e) {
      await ops.block(`error: ${messageOf(e)}`);
    }
  }

  interrupt(questId: string, reason: string): number {
    return this.guards.force(questId, reason);
  }

  guarded(questId: string): boolean {
    return this.guards.active(questId);
  }

  async resume(questId: string, text: string): Promise<void> {
    const { life } = this.d;
    const ops = new QuestOps(this.d, questId);
    try {
      life.resolveHuman(questId);
      life.event(questId, "user_guidance", text);
      const def = this.definition(questId);
      const start = def.steps.find((s) => s.resume);
      if (!start) throw new ConfigError(`pipeline ${def.id} has no resume step`);
      this.assumeAncestors(questId, def, start.id);
      this.reset(questId, dependentsOf(def, start.id), "guidance");
      await this.loop(ops, def, new Map([[start.id, { prompt: `User guidance: ${text}` }]]));
    } catch (e) {
      await ops.block(`error: ${messageOf(e)}`);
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
    const ops = new QuestOps(this.d, questId);
    try {
      const def = this.definition(questId);
      const waiting = this.waitingSteps(questId, def);
      if (!waiting.length) return;
      const inputs: Inputs = new Map();
      for (const step of waiting) {
        const result = this.waitExpired(questId, step)
          ? outcome("timeout", `waited longer than ${String(step.maxWaitMin)} min`)
          : await this.exec(ops, def, step, undefined, false);
        if (!(await settle({ d: this.d, ops, def, step, inputs }, result))) return;
      }
      await this.loop(ops, def, inputs);
    } catch (e) {
      await ops.block(`error: ${messageOf(e)}`);
    }
  }

  private waitExpired(questId: string, step: Step): boolean {
    if (step.maxWaitMin === undefined) return false;
    const row = this.d.store.steps.list(questId).find((r) => r.step_id === step.id);
    const since = row?.entered_at ?? row?.updated_at ?? Date.now();
    return Date.now() - since >= step.maxWaitMin * 60_000;
  }

  private async exec(ops: QuestOps, def: PipelineDef, step: Step, input: StepInput | undefined, entering: boolean): Promise<StepResult> {
    try {
      return await guardedRun({
        d: this.d,
        ops,
        step,
        guards: this.guards,
        tickMs: this.tickMs,
        run: () => this.d.kinds.step(step.kind).run({ ops, step, def, input, entering }),
      });
    } catch (e) {
      return { kind: "error", error: toStepError(e) };
    }
  }

  private waitingSteps(questId: string, def: PipelineDef): Step[] {
    const states = this.states(questId);
    return def.steps.filter((s) => s.kind !== "approval" && states.get(s.id) === "waiting");
  }

  hasWaiting(questId: string): boolean {
    return this.waitingSteps(questId, this.definition(questId)).length > 0;
  }

  async signal(questId: string, signal: StepSignal): Promise<SignalOutcome> {
    const def = this.definition(questId);
    const ops = new QuestOps(this.d, questId);
    const states = this.states(questId);
    let error: string | undefined;
    for (const step of def.steps) {
      const state = states.get(step.id);
      if (state !== "needs_human" && state !== "waiting") continue;
      const kind = this.d.kinds.step(step.kind);
      if (kind.signal === undefined) continue;
      const res = await kind.signal({ ops, step, def, input: undefined, entering: false }, signal);
      if (!res.handled) {
        error = res.error ?? error;
        continue;
      }
      return this.applySignal(ops, def, step, res);
    }
    return { ok: false, error: error ?? "nothing is waiting for that", rerun: false };
  }

  private async applySignal(ops: QuestOps, def: PipelineDef, step: Step, res: SignalResult): Promise<SignalOutcome> {
    const { store, life } = this.d;
    const { machine } = life;
    if (store.quests.must(ops.questId).needs_human) life.resolveHuman(ops.questId);
    if (res.rerun) {
      machine.step(ops.questId, step.id, { type: "decided", verdict: "rerun", detail: res.detail ?? "" });
      return { ok: true, rerun: true };
    }
    const inputs: Inputs = new Map();
    const scope: Settling = { d: this.d, ops, def, step, inputs };
    if (res.status === "revise") {
      if (await decide(scope, "revise", res.detail ?? "")) await this.loop(ops, def, inputs);
      return { ok: true, rerun: false };
    }
    if (res.status === "success") {
      await decide(scope, "success", res.detail ?? "approved");
      if (res.event !== undefined) life.event(ops.questId, res.event.kind, res.event.detail);
      await this.loop(ops, def, new Map());
    }
    return { ok: true, rerun: false };
  }

  private stopped(ops: QuestOps): boolean {
    const q = ops.quest();
    return haltsExecution({
      steps: [],
      completed: Boolean(q.completed),
      terminated: Boolean(q.terminated),
      needsHuman: Boolean(q.needs_human),
      pause: parsePause(this.d.store.stepState.pause(ops.questId))?.reason,
    });
  }

  private ready(ops: QuestOps, def: PipelineDef): Step[] {
    const states = this.states(ops.questId);
    const state = (id: string): StepState => states.get(id) ?? "pending";
    const ready = def.steps.filter(
      (s) => state(s.id) === "ready" || (state(s.id) === "pending" && s.needs.every((n) => isSettled(state(n)))),
    );
    const safe = ready.filter((s) => this.d.kinds.step(s.kind).parallelSafe(s, ops));
    if (safe.length > 1) return safe;
    return ready.slice(0, 1);
  }

  private async loop(
    ops: QuestOps,
    def: PipelineDef,
    inputs: Inputs,
    force: Set<string> = new Set(),
    resumed: Set<string> = new Set(),
  ): Promise<void> {
    const { machine } = this.d.life;
    for (let first = true; ; first = false) {
      if (this.stopped(ops)) return;
      if (!first && (await ops.bail())) return;
      const batch = this.ready(ops, def);
      const lead = batch[0];
      if (!lead) {
        this.finishIfDone(ops, def);
        return;
      }
      const skipped = this.untriggered(ops.questId, def, batch, inputs, force);
      if (skipped.length > 0) {
        for (const step of skipped) machine.step(ops.questId, step.id, { type: "skip", reason: "nothing to redo" });
        continue;
      }
      this.d.life.setStage(ops.questId, lead.stage ?? lead.id);
      this.begin(ops.questId, batch);
      const outs = await Promise.all(
        batch.map((step) => {
          const input = inputs.get(step.id);
          inputs.delete(step.id);
          force.delete(step.id);
          const entering = !resumed.delete(step.id);
          return this.exec(ops, def, step, input, entering);
        }),
      );
      if (!(await this.settleBatch(ops, def, batch, outs, inputs))) return;
    }
  }

  private begin(questId: string, batch: Step[]): void {
    const { machine } = this.d.life;
    for (const step of batch) {
      if (machine.state(questId, step.id) === "pending") machine.step(questId, step.id, { type: "ready" });
      machine.step(questId, step.id, { type: "start" });
    }
  }

  private async settleBatch(ops: QuestOps, def: PipelineDef, batch: Step[], outs: StepResult[], inputs: Inputs): Promise<boolean> {
    let go = true;
    for (const [i, step] of batch.entries()) {
      const result = required(outs[i], "outcome");
      if (go) go = await settle({ d: this.d, ops, def, step, inputs }, result);
      else this.reset(ops.questId, [step.id], "rewind");
    }
    return go;
  }

  private untriggered(questId: string, def: PipelineDef, batch: Step[], inputs: Inputs, force: Set<string>): Step[] {
    const states = this.states(questId);
    const byId = new Map(def.steps.map((x) => [x.id, x]));
    const ran = (id: string): boolean => byId.get(id)?.with.onlyOnLoop === true && states.get(id) === "succeeded";
    return batch.filter((x) => x.with.onlyOnLoop === true && !inputs.has(x.id) && !force.has(x.id) && !x.needs.some(ran));
  }

  private finishIfDone(ops: QuestOps, def: PipelineDef): void {
    const states = this.states(ops.questId);
    if (allSettled(def.steps.map((s) => states.get(s.id) ?? "pending"))) this.d.life.complete(ops.questId);
  }
}
