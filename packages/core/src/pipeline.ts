import { type SignalResult, type StepInput, type StepOutcome, type StepSignal, outcome } from "@arise/sdk";
import { EventBus } from "./bus.js";
import type { AriseConfig } from "./config.js";
import { type EngineDeps, type PollRegistry, QuestOps } from "./engine/context.js";
import { KindRegistry } from "./engine/kind-registry.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Ports } from "@arise/sdk";
import { type Registries, standardLayers } from "./registry/load.js";
import type { PipelineDef, Step } from "./registry/schemas.js";
import { loadRegistries } from "./registry/validate.js";
import { required } from "./required.js";
import type { StepStatus, Store } from "./store.js";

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
}

const NO_POLLS: PollRegistry = { ensure: () => undefined, drop: () => undefined };

export interface SignalOutcome {
  ok: boolean;
  error?: string;
  rerun: boolean;
}

type Inputs = Map<string, StepInput>;

const SKIPPED = "skipped:";

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function dependentsOf(def: PipelineDef, id: string): string[] {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of def.steps) {
      if (!out.has(s.id) && s.needs.some((n) => out.has(n))) {
        out.add(s.id);
        grew = true;
      }
    }
  }
  return [...out];
}

export function ancestorsOf(def: PipelineDef, id: string): string[] {
  const byId = new Map(def.steps.map((s) => [s.id, s]));
  const out = new Set<string>();
  const stack = [...(byId.get(id)?.needs ?? [])];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (out.has(next)) continue;
    out.add(next);
    stack.push(...(byId.get(next)?.needs ?? []));
  }
  return [...out];
}

export class Pipeline {
  private d: EngineDeps;
  private readonly advancing = new Set<string>();
  private readonly dirty = new Set<string>();

  constructor(deps: PipelineDeps) {
    const r = deps.registries ?? loadRegistries(standardLayers(null, null), deps.config.agents);
    const { registries: _, kinds, bus, polls, env, home, ...rest } = deps;
    this.d = {
      ...rest,
      ...r,
      kinds: kinds ?? new KindRegistry(),
      bus: bus ?? new EventBus(deps.store),
      polls: polls ?? NO_POLLS,
      env: env ?? ((name) => process.env[name]),
      home: home ?? null,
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
    const id = this.d.store.mustQuest(questId).pipeline;
    const e = this.d.pipelines.get(id);
    if (!e?.enabled) throw new Error(`unknown pipeline ${id}`);
    return e.value;
  }

  get registries(): Registries {
    const { bots, skills, tools, mcps, pipelines, cron, webhooks, notifiers, watchers } = this.d;
    return { bots, skills, tools, mcps, pipelines, cron, webhooks, notifiers, watchers };
  }

  private statuses(questId: string): Map<string, StepStatus> {
    return new Map(this.d.store.steps(questId).map((r) => [r.step_id, r.status]));
  }

  private reset(questId: string, ids: string[]): void {
    for (const id of ids) this.d.store.setStep(questId, id, "pending");
  }

  private settleAncestors(questId: string, def: PipelineDef, id: string): void {
    const status = this.statuses(questId);
    for (const a of ancestorsOf(def, id)) if (status.get(a) !== "success") this.d.store.setStep(questId, a, "success", "assumed");
  }

  async run(questId: string): Promise<void> {
    const { store, life, ports, config } = this.d;
    const ops = new QuestOps(this.d, questId);
    try {
      const q = store.mustQuest(questId);
      const def = this.definition(questId);
      const first = required(def.steps[0], "step");
      life.setStage(questId, first.stage ?? first.id);
      const repo = store.mustRepo(q.repo_id);
      const dir = q.worktree ?? (await ports.workspace.create(repo.path, required(q.branch, "branch"), config.workspace.baseBranch));
      if (q.worktree === null) life.setWorkspace(questId, dir);
      store.removeFact(questId, "rerun");
      this.reset(
        questId,
        def.steps.map((s) => s.id),
      );
      await this.loop(ops, def, new Map());
    } catch (e) {
      await ops.block(`error: ${messageOf(e)}`);
    }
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
    const q = store.quest(questId);
    if (!q || q.completed || q.terminated || q.needs_human) return;
    const ops = new QuestOps(this.d, questId);
    try {
      const def = this.definition(questId);
      const waiting = this.waitingSteps(questId, def);
      if (!waiting.length) return;
      const inputs: Inputs = new Map();
      for (const step of waiting) {
        const out = await this.d.kinds.step(step.kind).run({ ops, step, def, input: undefined, entering: false });
        if (!(await this.settle(ops, def, step, out, inputs))) return;
      }
      await this.loop(ops, def, inputs);
    } catch (e) {
      await ops.block(`error: ${messageOf(e)}`);
    }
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
      if (store.mustQuest(questId).needs_human) life.resolveHuman(questId);
      store.setStep(questId, gate.id, "success", "approved");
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
    if (store.mustQuest(ops.questId).needs_human) life.resolveHuman(ops.questId);
    if (res.rerun) {
      store.setFact(ops.questId, "rerun", true);
      return { ok: true, rerun: true };
    }
    if (res.status === "changes") {
      const inputs: Inputs = new Map();
      if (await this.settle(ops, def, step, outcome("changes", res.detail ?? ""), inputs)) await this.loop(ops, def, inputs);
      return { ok: true, rerun: false };
    }
    if (res.status === "success") {
      store.setStep(ops.questId, step.id, "success", res.detail ?? "approved");
      await this.loop(ops, def, new Map());
    }
    return { ok: true, rerun: false };
  }

  private stopped(ops: QuestOps): boolean {
    const q = ops.quest();
    return Boolean(q.needs_human || q.completed || q.terminated);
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

  private async loop(ops: QuestOps, def: PipelineDef, inputs: Inputs): Promise<void> {
    for (let first = true; ; first = false) {
      if (this.stopped(ops)) return;
      if (!first && (await ops.bail())) return;
      const batch = this.ready(ops, def);
      const lead = batch[0];
      if (!lead) {
        this.finishIfDone(ops, def);
        return;
      }
      const skipped = this.untriggered(ops.questId, def, batch, inputs);
      if (skipped.length > 0) {
        for (const step of skipped) this.d.store.setStep(ops.questId, step.id, "success", `${SKIPPED} nothing to redo`);
        continue;
      }
      this.d.life.setStage(ops.questId, lead.stage ?? lead.id);
      for (const step of batch) this.d.store.setStep(ops.questId, step.id, "running");
      const outs = await Promise.all(
        batch.map((step) => {
          const input = inputs.get(step.id);
          inputs.delete(step.id);
          return this.d.kinds.step(step.kind).run({ ops, step, def, input, entering: true });
        }),
      );
      let go = true;
      for (const [i, step] of batch.entries()) {
        const out = required(outs[i], "outcome");
        if (go) go = await this.settle(ops, def, step, out, inputs);
        else this.d.store.setStep(ops.questId, step.id, "pending");
      }
      if (!go) return;
    }
  }

  private untriggered(questId: string, def: PipelineDef, batch: Step[], inputs: Inputs): Step[] {
    const rows = new Map(this.d.store.steps(questId).map((r) => [r.step_id, r]));
    const byId = new Map(def.steps.map((x) => [x.id, x]));
    const ran = (id: string): boolean => {
      const row = rows.get(id);
      return byId.get(id)?.with.onlyOnLoop === true && row?.status === "success" && !(row.detail ?? "").startsWith(SKIPPED);
    };
    return batch.filter((x) => x.with.onlyOnLoop === true && !inputs.has(x.id) && !x.needs.some(ran));
  }

  private finishIfDone(ops: QuestOps, def: PipelineDef): void {
    const status = this.statuses(ops.questId);
    if (def.steps.every((s) => status.get(s.id) === "success")) this.d.life.complete(ops.questId);
  }

  private async settle(ops: QuestOps, def: PipelineDef, step: Step, out: StepOutcome, inputs: Inputs): Promise<boolean> {
    const { store, life } = this.d;
    const id = ops.questId;
    const detail = out.detail.slice(0, 4000);
    switch (out.kind) {
      case "success":
        store.setStep(id, step.id, "success", detail);
        if (step.emit) life.event(id, step.emit, detail);
        return true;
      case "wait":
        store.setStep(id, step.id, "wait", detail);
        return false;
      case "halt":
        store.setStep(id, step.id, "halted", detail);
        return false;
      case "fail":
      case "changes": {
        store.setStep(id, step.id, out.kind, detail);
        const rule = step.on[out.kind];
        if (!rule) {
          await ops.block(`${step.id} ${out.kind}: ${detail.slice(0, 500)}`);
          return false;
        }
        const own = rule.maxLoops !== undefined;
        const ok = await ops.bumpLoop(
          rule.maxLoops ?? ops.limits().maxFixLoops,
          rule.exhausted ?? `${step.id} loop limit exceeded`,
          own ? `${step.id}.${out.kind}` : undefined,
        );
        if (!ok) return false;
        this.reset(id, dependentsOf(def, rule.goto));
        inputs.set(rule.goto, { prompt: await ops.render(rule.prompt, { detail: out.detail }), commit: rule.commit });
        return true;
      }
    }
  }
}
