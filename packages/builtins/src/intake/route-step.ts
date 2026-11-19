import { type StepContext, type StepSignal, defineStep, expandAnswers, outcome, parseQuestions, z } from "@arise/sdk";
import {
  type IntakeMode,
  type IntakeReply,
  type Route,
  checkRoute,
  finalizePrompt,
  intakePrompt,
  parseIntakeReply,
  retryPrompt,
} from "./protocol.js";

export const DISPATCH_EVENT = "intake.dispatch";

const OptionsSchema = z.object({
  general: z.string().default("general"),
  maxQuestionRounds: z.number().int().positive().default(3),
  retries: z.number().int().nonnegative().default(2),
});

type Options = z.infer<typeof OptionsSchema>;
type Ctx = StepContext<Options>;
type State = "none" | "asking" | "answered" | "routed";
type Decision = IntakeReply;

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function num(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function stateOf(ctx: Ctx): State {
  const s = str(ctx.facts.get("intake.state"));
  return s === "asking" || s === "answered" || s === "routed" ? s : "none";
}

function modeOf(ctx: Ctx): IntakeMode {
  return ctx.facts.get("intake.mode") === "autonomous" ? "autonomous" : "interactive";
}

function originFacts(ctx: Ctx): Record<string, unknown> {
  const saved = ctx.facts.get("intake.facts");
  if (typeof saved === "object" && saved !== null && !Array.isArray(saved)) return saved as Record<string, unknown>;
  const own = Object.fromEntries(Object.entries(ctx.facts.all()).filter(([k]) => !k.startsWith("intake.") && k !== "hint"));
  ctx.facts.set("intake.facts", own);
  return own;
}

function verify(ctx: Ctx, reply: IntakeReply): Decision {
  if (reply.kind !== "route") return reply;
  const error = checkRoute(reply.route, ctx.pipelines(), ctx.repos(), ctx.quest().pipeline);
  return error === null ? reply : { kind: "invalid", error };
}

async function decide(ctx: Ctx, prompt: string): Promise<Decision> {
  const bot = ctx.step.bot ?? "orchestrator";
  let reply = verify(ctx, parseIntakeReply(await ctx.agent(bot, prompt, { session: "intake" })));
  for (let i = 0; i < ctx.options.retries && reply.kind === "invalid"; i++) {
    reply = verify(ctx, parseIntakeReply(await ctx.agent(bot, retryPrompt(reply.error), { session: "intake" })));
  }
  return reply;
}

function ask(ctx: Ctx, body: string): void {
  ctx.facts.set("intake.state", "asking");
  ctx.facts.set("plan.state", "asking");
  ctx.facts.set("plan.questions", body);
  ctx.facts.set("intake.questionRounds", num(ctx.facts.get("intake.questionRounds")) + 1);
  ctx.pauseClock();
  ctx.hint({ status: "awaiting_answers", lane: "needs_you" });
  ctx.event("intake_questions", body);
}

function routeText(route: Route): string {
  return `routed to ${route.pipeline}${route.repo === "" ? "" : ` on ${route.repo}`}`;
}

function dispatch(ctx: Ctx, route: Route): string {
  const quest = ctx.quest();
  ctx.facts.set("intake.state", "routed");
  ctx.facts.set("intake.route", route);
  ctx.facts.remove("plan.state");
  ctx.facts.remove("plan.questions");
  const facts = { ...originFacts(ctx), "intake.parent": quest.id };
  ctx.emit(DISPATCH_EVENT, { quest: quest.id, ...route, facts }, { key: `intake:${quest.id}` });
  const text = routeText(route);
  ctx.event("intake_routed", `${text}\n\n${route.prompt}`);
  return text;
}

async function run(ctx: Ctx) {
  const state = stateOf(ctx);
  if (state === "routed") return outcome("success", str(ctx.facts.get("intake.routed")) ?? "routed");
  originFacts(ctx);
  const input = state === "answered" ? str(ctx.facts.get("intake.input")) : undefined;
  const request = intakePrompt({
    mode: modeOf(ctx),
    request: ctx.quest().prompt,
    pipelines: ctx.pipelines(),
    repos: ctx.repos(),
    self: ctx.quest().pipeline,
    general: ctx.options.general,
    origin: ctx.quest().repoPath,
  });
  let reply = await decide(ctx, input ?? request);
  if (await ctx.bail()) return outcome("halt");
  if (reply.kind === "questions" && num(ctx.facts.get("intake.questionRounds")) >= ctx.options.maxQuestionRounds) {
    reply = await decide(ctx, finalizePrompt());
    if (await ctx.bail()) return outcome("halt");
  }
  switch (reply.kind) {
    case "invalid":
      return outcome("fail", `orchestrator reply rejected: ${reply.error}`);
    case "questions":
      ask(ctx, reply.body);
      await ctx.notify({ kind: "question", text: reply.body, actions: ["accept", "stop"] });
      return outcome("halt", "awaiting answers");
    case "route": {
      const text = dispatch(ctx, reply.route);
      ctx.facts.set("intake.routed", text);
      return outcome("success", text);
    }
  }
}

function answer(ctx: Ctx, text: string) {
  if (stateOf(ctx) !== "asking") return { handled: false, error: "quest is not waiting for answers" };
  const expanded = expandAnswers(parseQuestions(str(ctx.facts.get("plan.questions")) ?? ""), text);
  ctx.facts.set("intake.state", "answered");
  ctx.facts.set("intake.input", `Answers from the requester:\n${expanded}\n\nReply with Form 1 or Form 2.`);
  ctx.facts.remove("plan.state");
  ctx.hint(null);
  ctx.resumeClock();
  ctx.event("intake_answers", expanded);
  return { handled: true, rerun: true };
}

async function signal(ctx: Ctx, s: StepSignal) {
  switch (s.kind) {
    case "accept":
      return answer(ctx, "yes all");
    case "answer":
      return answer(ctx, s.text);
    case "approve":
    case "feedback":
      return { handled: false, error: "the orchestrator only takes answers" };
  }
}

export const routeStep = defineStep<Options>({ schema: OptionsSchema, run, signal });
