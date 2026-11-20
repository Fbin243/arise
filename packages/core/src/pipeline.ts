import { type SignalResult, type StepInput, type StepOutcome, type StepSignal, outcome } from "@arise/sdk";
import { EventBus } from "./bus.js";
import type { AriseConfig } from "./config.js";
import { type EngineDeps, type PollRegistry, QuestOps } from "./engine/context.js";
import { ancestorsOf, dependentsOf } from "./engine/graph.js";
import { KindRegistry } from "./engine/kind-registry.js";
import { type Inputs, settle } from "./engine/settle.js";
import { type ContinueOpts, planContinue } from "./recovery/continue.js";
import { GuardSet, guardedRun } from "./recovery/guard.js";
import { isManualPause } from "./recovery/policy.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Ports } from "@arise/sdk";
import { type Registries, standardLayers } from "./registry/load.js";
import type { PipelineDef, Step } from "./registry/schemas.js";
import { loadRegistries } from "./registry/validate.js";
import { required } from "./required.js";
import type { StepStatus, Store } from "./store/index.js";

export interface PipelineDeps {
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

const SKIPPED = "skipped:";

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export { ancestorsOf, dependentsOf };

export class Pipeline {
  private d: EngineDeps;
  private readonly advancing = new Set<string>();
  private readonly dirty = new Set<string>();
  private readonly guards = new GuardSet();
  private readonly tickMs: number;

  constructor(deps: PipelineDeps) {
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
    if (!e?.enabled) throw new Error(`unknown pipeline ${id}`);
    return e.value;
  }

  get registries(): Registries {
    const { bots, skills, tools, mcps, pipelines, cron, webhooks, notifiers } = this.d;
    return { bots, skills, tools, mcps, pipelines, cron, webhooks, notifiers };
  }

  private statuses(questId: string): Map<string, StepStatus> {
    return new Map(this.d.store.steps.list(questId).map((r) => [r.step_id, r.status]));
  }

  private reset(questId: string, ids: string[]): void {
    for (const id of ids) this.d.store.steps.set(questId, id, "pending");
  }

  private settleAncestors(questId: string, def: PipelineDef, id: string): void {
    const status = this.statuses(questId);
    for (const a of ancestorsOf(def, id)) if (status.get(a) !== "success") this.d.store.steps.set(questId, a, "success", "assumed");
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
      store.stepState.setRerun(questId, false);
      if (mode === "fresh") {
        this.restart(questId, def);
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

  private restart(questId: string, def: PipelineDef): void {
    const { store } = this.d;
    store.stepState.clearPause(questId);
    store.stepState.clearAllCounters(questId);
    this.reset(
      questId,
      def.steps.map((s) => s.id),
    );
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
      if (!start) throw new Error(`pipeline ${def.id} has no resume step`);
      this.settleAncestors(questId, def, start.id);
      this.reset(questId, dependentsOf(def, start.id));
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
        const out = this.waitExpired(questId, step)
          ? outcome("timeout", `waited longer than ${String(step.maxWaitMin)} min`)
          : await this.exec(ops, def, step, undefined, false);
        if (!(await settle(this.d, ops, def, step, out, inputs, false))) return;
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

  private exec(ops: QuestOps, def: PipelineDef, step: Step, input: StepInput | undefined, entering: boolean): Promise<StepOutcome> {
    return guardedRun({
      d: this.d,
      ops,
      step,
      guards: this.guards,
      tickMs: this.tickMs,
      run: () => this.d.kinds.step(step.kind).run({ ops, step, def, input, entering }),
    });
  }

  private waitingSteps(questId: string, def: PipelineDef): Step[] {
    const status = this.statuses(questId);
    return def.steps.filter((s) => s.kind !== "approval" && status.get(s.id) === "wait");
  }

  hasWaiting(questId: string): boolean {
    return this.waitingSteps(questId, this.definition(questId)).length > 0;
  }

  async signal(questId: string, signal: StepSignal): Promise<SignalOutcome> {
    const { store, life } = this.d;
    const def = this.definition(questId);
    const ops = new QuestOps(this.d, questId);
    const status = this.statuses(questId);
    const gate = signal.kind === "approve" ? def.steps.find((s) => s.kind === "approval" && status.get(s.id) === "wait") : undefined;
    if (gate) {
      if (store.quests.must(questId).needs_human) life.resolveHuman(questId);
      store.steps.set(questId, gate.id, "success", "approved");
      life.event(questId, "approved", gate.id);
      await this.loop(ops, def, new Map());
      return { ok: true, rerun: false };
    }
    let error: string | undefined;
    for (const step of def.steps) {
      const state = status.get(step.id);
      if (state !== "halted" && state !== "wait") continue;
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
    if (store.quests.must(ops.questId).needs_human) life.resolveHuman(ops.questId);
    if (res.rerun) {
      store.stepState.setRerun(ops.questId, true);
      return { ok: true, rerun: true };
    }
    if (res.status === "changes") {
      const inputs: Inputs = new Map();
      if (await settle(this.d, ops, def, step, outcome("changes", res.detail ?? ""), inputs)) await this.loop(ops, def, inputs);
      return { ok: true, rerun: false };
    }
    if (res.status === "success") {
      store.steps.set(ops.questId, step.id, "success", res.detail ?? "approved");
      await this.loop(ops, def, new Map());
    }
    return { ok: true, rerun: false };
  }

  private stopped(ops: QuestOps): boolean {
    const q = ops.quest();
    return Boolean(q.needs_human || q.completed || q.terminated || isManualPause(this.d.store.stepState.pause(ops.questId)));
  }

  private ready(ops: QuestOps, def: PipelineDef): Step[] {
    const status = this.statuses(ops.questId);
    const ready = def.steps.filter(
      (s) => (status.get(s.id) ?? "pending") === "pending" && s.needs.every((n) => status.get(n) === "success"),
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
        for (const step of skipped) this.d.store.steps.set(ops.questId, step.id, "success", `${SKIPPED} nothing to redo`);
        continue;
      }
      this.d.life.setStage(ops.questId, lead.stage ?? lead.id);
      for (const step of batch) this.d.store.steps.set(ops.questId, step.id, "running");
      const outs = await Promise.all(
        batch.map((step) => {
          const input = inputs.get(step.id);
          inputs.delete(step.id);
          force.delete(step.id);
          const entering = !resumed.delete(step.id);
          return this.exec(ops, def, step, input, entering);
        }),
      );
      let go = true;
      for (const [i, step] of batch.entries()) {
        const out = required(outs[i], "outcome");
        if (go) go = await settle(this.d, ops, def, step, out, inputs);
        else this.d.store.steps.set(ops.questId, step.id, "pending");
      }
      if (!go) return;
    }
  }

  private untriggered(questId: string, def: PipelineDef, batch: Step[], inputs: Inputs, force: Set<string>): Step[] {
    const rows = new Map(this.d.store.steps.list(questId).map((r) => [r.step_id, r]));
    const byId = new Map(def.steps.map((x) => [x.id, x]));
    const ran = (id: string): boolean => {
      const row = rows.get(id);
      return byId.get(id)?.with.onlyOnLoop === true && row?.status === "success" && !(row.detail ?? "").startsWith(SKIPPED);
    };
    return batch.filter((x) => x.with.onlyOnLoop === true && !inputs.has(x.id) && !force.has(x.id) && !x.needs.some(ran));
  }

  private finishIfDone(ops: QuestOps, def: PipelineDef): void {
    const status = this.statuses(ops.questId);
    if (def.steps.every((s) => status.get(s.id) === "success")) this.d.life.complete(ops.questId);
  }
}
