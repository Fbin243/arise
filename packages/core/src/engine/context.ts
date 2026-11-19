import type {
  AgentRunArgs,
  AgentRunResult,
  BotInfo,
  EmitOptions,
  EmittedEvent,
  FactsApi,
  NotifyEvent,
  SignalResult,
  StatusHint,
  StepInput,
  StepOutcome,
  StepSignal,
} from "@arise/sdk";
import { checkBudget } from "../budget.js";
import type { EventBus } from "../bus.js";
import type { AriseConfig } from "../config.js";
import type { Lifecycle } from "../lifecycle.js";
import type { Registries } from "../registry/load.js";
import { resolveBotId } from "../registry/validate.js";
import { scriptDirs } from "../script/protocol.js";
import type { Bot, PipelineDef, Poll, Step } from "../registry/schemas.js";
import { classifyError } from "../recovery/classify.js";
import { required } from "../required.js";
import type { QuestRow, Store } from "../store.js";
import type { Ports } from "@arise/sdk";
import { type StepBindings, resolveBinding } from "./binding.js";
import type { KindRegistry } from "./kind-registry.js";
import { type Vars, flatten, renderString, stringify } from "./template.js";
import { watchHint } from "./watch-hint.js";

export interface PollSpec {
  questId: string;
  stepId: string;
  every: string;
  probe?: string;
  with: Record<string, unknown>;
}

export interface PollRegistry {
  ensure(spec: PollSpec): void;
  drop(questId: string, stepId: string): void;
}

export interface EngineDeps extends Registries {
  store: Store;
  life: Lifecycle;
  ports: Ports;
  config: AriseConfig;
  kinds: KindRegistry;
  bus: EventBus;
  polls: PollRegistry;
  env: (name: string) => string | undefined;
  home: string | null;
  random: () => number;
  stopFileExists: () => boolean;
  useRepo?: (path: string) => Promise<string>;
}

export interface RunContext {
  ops: QuestOps;
  step: Step;
  def: PipelineDef;
  input: StepInput | undefined;
  entering: boolean;
}

export interface StepKind {
  id: string;
  parallelSafe: (step: Step, ops: QuestOps) => boolean;
  run: (ctx: RunContext) => Promise<StepOutcome>;
  signal?: (ctx: RunContext, signal: StepSignal) => Promise<SignalResult>;
}

function startOfDay(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export class StepCancelled extends Error {
  constructor(readonly owner: string) {
    super(`step ${owner} was cancelled`);
  }
}

export interface StepRun {
  owner: string;
  sessions: Set<string>;
  ctl: AbortController;
  cancelled: boolean;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class QuestOps {
  private readonly runs = new Map<string, StepRun>();

  constructor(
    readonly d: EngineDeps,
    readonly questId: string,
  ) {}

  quest(): QuestRow {
    return this.d.store.mustQuest(this.questId);
  }

  dir(): string {
    return required(this.quest().worktree, "worktree");
  }

  scriptDirs(): string[] {
    return scriptDirs(this.d.pipelines.get(this.quest().pipeline)?.path, this.d.home);
  }

  repoPath(): string {
    return this.d.store.mustRepo(this.quest().repo_id).path;
  }

  async useRepo(path: string): Promise<void> {
    const { store, life, ports } = this.d;
    if (this.d.useRepo === undefined) throw new Error("this engine cannot switch repositories");
    const id = await this.d.useRepo(path);
    const q = this.quest();
    if (id === q.repo_id) return;
    const repo = store.mustRepo(id);
    const dir = await ports.workspace.create(repo.path, required(q.branch, "branch"), this.baseBranch());
    life.switchRepo(this.questId, id, dir);
    if (q.worktree !== null) await ports.workspace.remove(q.worktree).catch(() => undefined);
  }

  baseBranch(): string {
    return this.d.config.workspace.baseBranch;
  }

  bot(ref: string): Bot | undefined {
    const id = resolveBotId(this.d.bots, ref);
    const e = id === undefined ? undefined : this.d.bots.get(id);
    return e?.enabled ? e.value : undefined;
  }

  botInfo(ref: string): BotInfo | undefined {
    const b = this.bot(ref);
    return b === undefined ? undefined : { id: b.id, ...(b.name === undefined ? {} : { name: b.name }), model: b.model, access: b.access };
  }

  mustBot(ref: string): Bot {
    const b = this.bot(ref);
    if (!b) throw new Error(`unknown agent ${ref}`);
    return b;
  }

  facts(): FactsApi {
    const { store } = this.d;
    const id = this.questId;
    return {
      get: (key) => store.fact(id, key),
      set: (key, value) => store.setFact(id, key, value),
      remove: (key) => store.removeFact(id, key),
      all: () => store.facts(id),
    };
  }

  hint(hint: StatusHint | null): void {
    if (hint === null) this.d.store.removeFact(this.questId, "hint");
    else this.d.store.setFact(this.questId, "hint", hint);
  }

  vars(extra: Vars = {}): Vars {
    const q = this.quest();
    const facts = Object.fromEntries(Object.entries(this.d.store.facts(this.questId)).map(([k, v]) => [k, stringify(v)]));
    return {
      ...facts,
      "quest.id": q.id,
      "quest.title": q.title,
      "quest.prompt": q.prompt,
      "quest.branch": q.branch ?? "",
      "quest.pipeline": q.pipeline,
      prompt: q.prompt,
      title: q.title,
      branch: q.branch ?? "",
      ...extra,
    };
  }

  async render(tpl: string, extra: Vars = {}): Promise<string> {
    const vars = this.vars(extra);
    if (tpl.includes("{{diff}}") && vars.diff === undefined) vars.diff = await this.diff();
    return renderString(tpl, vars);
  }

  async diff(): Promise<string> {
    return this.d.ports.workspace.diffText(this.dir(), this.baseBranch());
  }

  eventVars(payload: Record<string, unknown>): Vars {
    return flatten(payload, "event.");
  }

  emit(name: string, payload: Record<string, unknown>, opts: EmitOptions = {}, source = `quest:${this.questId}`): boolean {
    return this.d.bus.emit(name, payload, { source, ...(opts.key === undefined ? {} : { key: opts.key }) }) !== undefined;
  }

  async notify(e: Omit<NotifyEvent, "questId">): Promise<void> {
    await this.d.ports.notifier.notify({ questId: this.questId, ...e });
  }

  begin(owner: string): StepRun {
    const run: StepRun = { owner, sessions: new Set(), ctl: new AbortController(), cancelled: false };
    this.runs.set(owner, run);
    return run;
  }

  runOf(owner: string): StepRun {
    return this.runs.get(owner) ?? this.begin(owner);
  }

  cancel(run: StepRun): void {
    run.cancelled = true;
    run.ctl.abort();
  }

  release(run: StepRun): void {
    if (this.runs.get(run.owner) === run) this.runs.delete(run.owner);
  }

  async agent(
    ref: string,
    prompt: string,
    opts: { session?: string; step?: StepBindings & { id: string }; owner?: string } = {},
  ): Promise<string> {
    const { life, store } = this.d;
    const run = this.runOf(opts.owner ?? opts.step?.id ?? "");
    const bot = this.mustBot(ref);
    const q = this.quest();
    const write = bot.access === "worktree-write";
    life.setActivity(this.questId, "active");
    const key = opts.session === undefined ? undefined : `session.${opts.session}`;
    const stored = key === undefined ? undefined : store.fact(this.questId, key);
    const named = typeof stored === "string" ? stored : undefined;
    const own = write ? (q.session_id ?? undefined) : undefined;
    const sessionId = key === undefined ? own : named;
    const binding = resolveBinding(this.d, bot, opts.step);
    const hint = watchHint(this.d.cron, this.questId);
    if (sessionId !== undefined) run.sessions.add(sessionId);
    const full = hint === "" ? binding : { ...binding, system: [binding.system.trim(), hint].filter((x) => x !== "").join("\n\n") };
    const { res, used } = await this.attempt(bot, { prompt, sessionId, step: opts.step?.id, binding: full }, run);
    if (run.cancelled) throw new StepCancelled(run.owner);
    if (key !== undefined) store.setFact(this.questId, key, res.sessionId);
    else if (write) life.setSession(this.questId, res.sessionId);
    life.recordCost(this.questId, bot.id, res.costUsd, res.tokens, {
      model: res.model ?? used,
      step: opts.step?.id,
      sessionId: res.sessionId,
    });
    life.event(this.questId, `agent:${bot.id}`, res.text);
    life.setActivity(this.questId, res.needsInput ? "waiting_input" : "idle");
    if (res.needsInput) await this.block(`${bot.id} needs input`);
    return res.text;
  }

  private async attempt(
    bot: Bot,
    job: { prompt: string; sessionId: string | undefined; step: string | undefined; binding: AgentRunArgs["binding"] },
    run: StepRun,
  ): Promise<{ res: AgentRunResult; used: string }> {
    const models = [bot.model, ...bot.fallbackModels];
    for (const [i, model] of models.entries()) {
      try {
        const res = await this.d.ports.runtime.runAgent({
          questId: this.questId,
          directory: this.dir(),
          agent: bot.id,
          model,
          prompt: job.prompt,
          sessionId: job.sessionId,
          ...(job.step === undefined ? {} : { step: job.step }),
          binding: job.binding,
          onSession: (id) => run.sessions.add(id),
          ...(i === 0 ? {} : { fallback: true }),
        });
        return { res, used: model };
      } catch (e) {
        if (run.cancelled) throw new StepCancelled(run.owner);
        const next = models[i + 1];
        if (next === undefined || classifyError(messageOf(e)) !== "quota") throw e;
        this.d.life.event(this.questId, "fallback", `${model} unavailable (${messageOf(e).slice(0, 200)}); trying ${next}`);
      }
    }
    throw new Error(`agent ${bot.id} produced no result`);
  }

  async block(reason: string): Promise<void> {
    await this.needsHuman(reason, ["retry", "stop"]);
  }

  async needsHuman(reason: string, actions: NotifyEvent["actions"]): Promise<void> {
    this.d.life.needsHuman(this.questId, reason);
    await this.d.ports.notifier
      .notify({ questId: this.questId, kind: "needs_human", text: reason, ...(actions === undefined ? {} : { actions }) })
      .catch(() => undefined);
  }

  limits(): AriseConfig["limits"] {
    const own = this.d.pipelines.get(this.quest().pipeline)?.value.limits ?? {};
    const { config } = this.d;
    return {
      ...config.limits,
      ...(own.maxFixLoops === undefined ? {} : { maxFixLoops: own.maxFixLoops }),
      ...(own.maxMinutes === undefined ? {} : { maxMinutes: own.maxMinutes }),
      ...(own.maxCostPerQuestUsd === undefined ? {} : { maxCostPerQuestUsd: own.maxCostPerQuestUsd }),
    };
  }

  private guard(): string | null {
    const { store } = this.d;
    const q = this.quest();
    const v = checkBudget(
      {
        questCostUsd: store.costOfQuest(this.questId),
        dayCostUsd: store.costSince(startOfDay()),
        questMinutes: q.started_at !== null ? (Date.now() - q.started_at) / 60000 : 0,
        fixLoops: q.fix_loops,
        stopFilePresent: this.d.stopFileExists(),
      },
      this.limits(),
    );
    return v.ok ? null : v.reason;
  }

  timeExceeded(): boolean {
    const q = this.quest();
    if (q.started_at === null || q.wait_since !== null) return false;
    return (Date.now() - q.started_at) / 60000 >= this.limits().maxMinutes;
  }

  async bail(): Promise<boolean> {
    if (this.quest().needs_human) return true;
    const reason = this.guard();
    if (!reason) return false;
    await this.block(reason);
    return true;
  }

  async bumpLoop(max: number, exhausted: string, scope?: string): Promise<boolean> {
    const total = this.d.life.bumpFixLoop(this.questId);
    const key = scope === undefined ? undefined : `loops.${scope}`;
    const own = key === undefined ? 0 : Number(this.d.store.fact(this.questId, key) ?? 0) + 1;
    if (key !== undefined) this.d.store.setFact(this.questId, key, own);
    const loops = key === undefined ? total : own;
    if (loops <= max) return true;
    await this.block(exhausted);
    return false;
  }

  async rebaseAndPush(): Promise<boolean> {
    const { ports, life } = this.d;
    const rb = await ports.workspace.rebase(this.dir(), this.baseBranch());
    if (!rb.ok) {
      await this.block("rebase conflict");
      return false;
    }
    await ports.workspace.push(this.dir(), required(this.quest().branch, "branch"));
    life.markPushed(this.questId);
    return true;
  }
}

export type { EmittedEvent, Poll };
