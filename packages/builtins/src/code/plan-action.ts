import { type StepContext, type StepSignal, caps, defineAction, expandAnswers, outcome, parseQuestions, z } from "@arise/sdk";
import { type CodeConfig, CodeConfigSchema } from "./config.js";
import { type PlanReply, finalizePrompt, parsePlanReply, planningPrompt } from "./plan-protocol.js";

const OptionsSchema = z.strictObject({
  agent: z.string().default("planner"),
  researcher: z.string().optional(),
  researchRounds: z.number().int().nonnegative().default(2),
});

const OutputsSchema = z.object({ text: z.string() });

type Options = z.infer<typeof OptionsSchema>;
type Ctx = StepContext<Options, CodeConfig>;
type Mode = "grill" | "direct" | "auto";
type PlanState = "none" | "asking" | "answered" | "approval" | "revising" | "approved";

const RESUME_EVENT: Record<string, string> = { answered: "plan_answers", revising: "plan_feedback", approved: "plan_approved" };

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function num(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function stateOf(ctx: Ctx): PlanState {
  const s = str(ctx.facts.get("plan.state"));
  return s === "asking" || s === "answered" || s === "approval" || s === "revising" || s === "approved" ? s : "none";
}

function modeOf(ctx: Ctx): Mode {
  const m = str(ctx.facts.get("plan.mode")) ?? ctx.config.plan.mode;
  return m === "grill" || m === "direct" ? m : "auto";
}

async function turn(ctx: Ctx, prompt: string): Promise<Exclude<PlanReply, { kind: "research" }>> {
  const agents = ctx.use(caps.agents);
  const planner = ctx.with.agent;
  const researcher = ctx.with.researcher === undefined ? undefined : agents.info(ctx.with.researcher);
  let reply: PlanReply = parsePlanReply((await agents.run({ agent: planner, prompt, session: "plan" })).text);
  for (let round = 0; round < ctx.with.researchRounds && reply.kind === "research" && researcher !== undefined; round++) {
    const findings = await agents.run({ agent: researcher.id, prompt: reply.asks.join("\n") });
    const next = `Research findings:\n${findings.text}\n\nContinue with Form 1 or Form 2.`;
    reply = parsePlanReply((await agents.run({ agent: planner, prompt: next, session: "plan" })).text);
  }
  return reply.kind === "research" ? { kind: "plan", body: reply.asks.join("\n") } : reply;
}

function awaitPlan(ctx: Ctx, state: "asking" | "approval", text: string): void {
  const human = ctx.use(caps.human);
  ctx.use(caps.facts).set("plan.state", state);
  human.pauseClock();
  if (state === "asking") {
    ctx.use(caps.facts).set("plan.questions", text);
    ctx.use(caps.facts).set("plan.questionRounds", num(ctx.facts.get("plan.questionRounds")) + 1);
    human.hint({ status: "awaiting_answers", lane: "needs_you" });
  } else {
    ctx.use(caps.facts).set("plan.text", text);
    human.hint({ status: "awaiting_plan", lane: "needs_you" });
  }
  ctx.use(caps.events).record(state === "asking" ? "plan_questions" : "plan_ready", text);
}

function resumePlan(ctx: Ctx, state: PlanState, input: string | null, detail: string): void {
  ctx.use(caps.facts).set("plan.state", state);
  if (input === null) ctx.use(caps.facts).remove("plan.input");
  else ctx.use(caps.facts).set("plan.input", input);
  if (state === "revising") ctx.use(caps.facts).set("plan.revisionRounds", num(ctx.facts.get("plan.revisionRounds")) + 1);
  ctx.use(caps.human).hint(null);
  ctx.use(caps.human).resumeClock();
  ctx.use(caps.events).record(RESUME_EVENT[state] ?? "plan_approved", detail);
}

async function run(ctx: Ctx) {
  const mode = modeOf(ctx);
  const state = stateOf(ctx);
  if (state === "approved") {
    const text = str(ctx.facts.get("plan.text")) ?? "";
    return outcome("success", text, { text });
  }
  const resumed = state === "answered" || state === "revising";
  const prompt = resumed ? (str(ctx.facts.get("plan.input")) ?? ctx.quest.prompt) : planningPrompt(mode, ctx.quest.prompt);
  const human = ctx.use(caps.human);
  let reply = await turn(ctx, prompt);
  if (await human.bail()) return outcome("halt");
  if (reply.kind === "questions" && (mode === "direct" || num(ctx.facts.get("plan.questionRounds")) >= ctx.config.plan.maxQuestionRounds)) {
    reply = await turn(ctx, finalizePrompt());
    if (await human.bail()) return outcome("halt");
  }
  if (reply.kind === "questions") {
    awaitPlan(ctx, "asking", reply.body);
    await ctx.use(caps.channels).send({ kind: "question", text: reply.body, actions: ["accept", "stop"] });
    return outcome("halt", "awaiting answers");
  }
  if (mode === "direct") {
    ctx.use(caps.facts).set("plan.text", reply.body);
    ctx.use(caps.events).record("plan_ready", reply.body);
    return outcome("success", reply.body, { text: reply.body });
  }
  awaitPlan(ctx, "approval", reply.body);
  await ctx.use(caps.channels).send({ kind: "review", text: reply.body, actions: ["approve", "reject", "stop"] });
  return outcome("halt", "awaiting approval");
}

function answer(ctx: Ctx, text: string) {
  if (stateOf(ctx) !== "asking") return { handled: false, error: "quest is not waiting for answers" };
  const expanded = expandAnswers(parseQuestions(str(ctx.facts.get("plan.questions")) ?? ""), text);
  resumePlan(ctx, "answered", `Answers from the user:\n${expanded}\n\nContinue with Form 1 or Form 2.`, expanded);
  return { handled: true, rerun: true };
}

function feedback(ctx: Ctx, text: string) {
  if (stateOf(ctx) !== "approval") return { handled: false, error: "quest is not waiting for plan approval" };
  if (num(ctx.facts.get("plan.revisionRounds")) >= ctx.config.plan.maxRevisionRounds) {
    return { handled: false, error: "revision limit reached; approve or reject the plan" };
  }
  const input = `The user asks for changes to the plan:\n${text}\n\nReply with a revised plan in Form 2 or ask Form 1 questions.`;
  resumePlan(ctx, "revising", input, text);
  return { handled: true, rerun: true };
}

function decision(ctx: Ctx, choice: string, note: string | undefined) {
  switch (choice) {
    case "approve":
      if (stateOf(ctx) !== "approval") return { handled: false, error: "quest is not waiting for plan approval" };
      resumePlan(ctx, "approved", null, "plan approved");
      return { handled: true, rerun: true };
    case "accept":
      return answer(ctx, "yes all");
    case "answer":
      return answer(ctx, note ?? "");
    default:
      return { handled: false, error: `the plan does not take the choice "${choice}"` };
  }
}

async function signal(ctx: Ctx, s: StepSignal) {
  switch (s.kind) {
    case "decide":
      return await decision(ctx, s.choice, s.note);
    case "message":
      return stateOf(ctx) === "asking" ? await answer(ctx, s.text) : await feedback(ctx, s.text);
  }
}

export const planAction = defineAction({
  id: "code.plan",
  options: OptionsSchema,
  outputs: OutputsSchema,
  config: CodeConfigSchema,
  requires: [caps.agents, caps.human, caps.events, caps.channels, caps.facts, caps.repo],
  run,
  signal,
});
