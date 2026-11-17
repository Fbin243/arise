import { type PlanReply, finalizePrompt, parsePlanReply, planningPrompt } from "../plan-protocol.js";
import { required } from "../required.js";
import { type QuestOps, type StepContext, type StepKind, type StepOutcome, outcome } from "./context.js";

type Mode = "grill" | "direct" | "auto";

function modeOf(ops: QuestOps): Mode {
  const m = ops.quest().plan_mode ?? ops.d.config.plan.mode;
  return m === "grill" || m === "direct" ? m : "auto";
}

function numberOr(v: unknown, fallback: number): number {
  return typeof v === "number" ? v : fallback;
}

async function turn(ctx: StepContext, prompt: string): Promise<Exclude<PlanReply, { kind: "research" }>> {
  const { ops, step } = ctx;
  const planner = required(step.bot, "bot");
  const researcher = typeof step.with.researcher === "string" ? ops.bot(step.with.researcher) : undefined;
  const rounds = numberOr(step.with.researchRounds, 2);
  let reply: PlanReply = parsePlanReply(await ops.agent(planner, prompt, true, step));
  for (let round = 0; round < rounds && reply.kind === "research" && researcher !== undefined; round++) {
    const findings = await ops.agent(researcher.id, reply.asks.join("\n"));
    reply = parsePlanReply(await ops.agent(planner, `Research findings:\n${findings}\n\nContinue with Form 1 or Form 2.`, true, step));
  }
  return reply.kind === "research" ? { kind: "plan", body: reply.asks.join("\n") } : reply;
}

async function run(ctx: StepContext): Promise<StepOutcome> {
  const { ops } = ctx;
  const { life, ports, config } = ops.d;
  const q = ops.quest();
  const id = ops.questId;
  if (q.plan_state === "approved") return outcome("success", required(q.plan_text, "plan"));
  const mode = modeOf(ops);
  const resumed = q.plan_state === "answered" || q.plan_state === "revising";
  const prompt = resumed ? required(q.plan_input, "plan input") : planningPrompt(mode, q.prompt);
  let reply = await turn(ctx, prompt);
  if (await ops.bail()) return outcome("halt");
  if (reply.kind === "questions" && (mode === "direct" || q.question_rounds >= config.plan.maxQuestionRounds)) {
    reply = await turn(ctx, finalizePrompt());
    if (await ops.bail()) return outcome("halt");
  }
  if (reply.kind === "questions") {
    life.awaitPlan(id, "asking", reply.body);
    await ports.notifier.notify({ questId: id, kind: "plan_questions", text: reply.body, actions: ["accept", "stop"] });
    return outcome("halt", "awaiting answers");
  }
  if (mode === "direct") {
    life.setPlan(id, reply.body);
    life.event(id, "plan_ready", reply.body);
    return outcome("success", reply.body);
  }
  life.awaitPlan(id, "approval", reply.body);
  await ports.notifier.notify({ questId: id, kind: "plan_ready", text: reply.body, actions: ["approve", "reject", "stop"] });
  return outcome("halt", "awaiting approval");
}

export const planKind: StepKind = { id: "plan", parallelSafe: () => false, run };
