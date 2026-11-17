import { checkBudget } from "../budget.js";
import type { AriseConfig } from "../config.js";
import type { Lifecycle } from "../lifecycle.js";
import type { PrSnapshot, Ports } from "../ports.js";
import type { Registries } from "../registry/load.js";
import type { Bot, PipelineDef, Step, StepKindId } from "../registry/schemas.js";
import { resolveBinding, type StepBindings } from "./binding.js";
import type { KindRegistry } from "./kind-registry.js";
import { resolveBotId } from "../registry/validate.js";
import { required } from "../required.js";
import type { QuestRow, Store } from "../store.js";

export interface EngineDeps extends Registries {
  store: Store;
  life: Lifecycle;
  ports: Ports;
  config: AriseConfig;
  kinds: KindRegistry;
  stopFileExists: () => boolean;
}

export type OutcomeKind = "success" | "fail" | "changes" | "wait" | "halt";

export interface StepOutcome {
  kind: OutcomeKind;
  detail: string;
}

export interface StepInput {
  prompt: string;
  commit?: string;
}

export interface StepContext {
  ops: QuestOps;
  step: Step;
  def: PipelineDef;
  input: StepInput | undefined;
  entering: boolean;
}

export interface StepKind {
  id: StepKindId;
  parallelSafe: (step: Step, ops: QuestOps) => boolean;
  run: (ctx: StepContext) => Promise<StepOutcome>;
}

export const outcome = (kind: OutcomeKind, detail = ""): StepOutcome => ({ kind, detail });

function startOfDay(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export class QuestOps {
  snapshot: PrSnapshot | undefined;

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

  repoPath(): string {
    return this.d.store.mustRepo(this.quest().repo_id).path;
  }

  bot(ref: string): Bot | undefined {
    const id = resolveBotId(this.d.bots, ref);
    const e = id === undefined ? undefined : this.d.bots.get(id);
    return e?.enabled ? e.value : undefined;
  }

  mustBot(ref: string): Bot {
    const b = this.bot(ref);
    if (!b) throw new Error(`unknown agent ${ref}`);
    return b;
  }

  async render(tpl: string, extra: Record<string, string> = {}): Promise<string> {
    const q = this.quest();
    const vars: Record<string, string> = {
      plan: q.plan_text ?? q.prompt,
      prompt: q.prompt,
      title: q.title,
      branch: q.branch ?? "",
      ...extra,
    };
    if (tpl.includes("{{diff}}")) vars.diff = await this.d.ports.workspace.diffText(this.dir(), this.d.config.merge.baseBranch);
    return tpl.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
  }

  async agent(ref: string, prompt: string, planSession = false, step?: StepBindings & { id: string }): Promise<string> {
    const { life, ports } = this.d;
    const bot = this.mustBot(ref);
    const q = this.quest();
    const write = bot.access === "worktree-write";
    life.setActivity(this.questId, "active");
    const planId = planSession ? (q.plan_session_id ?? undefined) : undefined;
    const sessionId = write ? (q.session_id ?? undefined) : planId;
    const res = await ports.runtime.runAgent({
      questId: this.questId,
      directory: this.dir(),
      agent: bot.id,
      model: bot.model,
      prompt,
      sessionId,
      ...(step === undefined ? {} : { step: step.id }),
      binding: resolveBinding(this.d, bot, step),
    });
    if (write) life.setSession(this.questId, res.sessionId);
    if (planSession) life.setPlanSession(this.questId, res.sessionId);
    life.recordCost(this.questId, bot.id, res.costUsd, res.tokens, {
      model: res.model ?? bot.model,
      step: step?.id,
      sessionId: res.sessionId,
    });
    life.event(this.questId, `agent:${bot.id}`, res.text);
    life.setActivity(this.questId, res.needsInput ? "waiting_input" : "idle");
    if (res.needsInput) await this.block(`${bot.id} needs input`);
    return res.text;
  }

  async block(reason: string): Promise<void> {
    this.d.life.needsHuman(this.questId, reason);
    await this.d.ports.notifier
      .notify({ questId: this.questId, kind: "needs_human", text: reason, actions: ["retry", "stop"] })
      .catch(() => undefined);
  }

  private guard(): string | null {
    const { store, config } = this.d;
    const q = this.quest();
    const v = checkBudget(
      {
        questCostUsd: store.costOfQuest(this.questId),
        dayCostUsd: store.costSince(startOfDay()),
        questMinutes: q.started_at !== null ? (Date.now() - q.started_at) / 60000 : 0,
        fixLoops: q.fix_loops,
        stopFilePresent: this.d.stopFileExists(),
      },
      config.limits,
    );
    return v.ok ? null : v.reason;
  }

  async bail(): Promise<boolean> {
    if (this.quest().needs_human) return true;
    const reason = this.guard();
    if (!reason) return false;
    await this.block(reason);
    return true;
  }

  async bumpLoop(max: number, exhausted: string): Promise<boolean> {
    const loops = this.d.life.bumpFixLoop(this.questId);
    if (loops <= max) return true;
    await this.block(exhausted);
    return false;
  }

  async rebaseAndPush(): Promise<boolean> {
    const { ports, config } = this.d;
    const rb = await ports.workspace.rebase(this.dir(), config.merge.baseBranch);
    if (!rb.ok) {
      await this.block("rebase conflict");
      return false;
    }
    await ports.workspace.push(this.dir(), required(this.quest().branch, "branch"));
    return true;
  }
}
