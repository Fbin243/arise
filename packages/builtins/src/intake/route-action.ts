import { type StepContext, type StepSignal, caps, defineAction, expandAnswers, outcome, parseQuestions, z } from "@arise/sdk";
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

const OptionsSchema = z.object({
  agent: z.string().default("orchestrator"),
  general: z.string().default("general"),
  maxQuestionRounds: z.number().int().positive().default(3),
  retries: z.number().int().nonnegative().default(2),
});

const OutputsSchema = z.object({
  pipeline: z.string(),
  title: z.string(),
  prompt: z.string(),
  facts: z.record(z.unknown()),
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
  ctx.use(caps.facts).set("intake.facts", own);
  return own;
}

function verify(ctx: Ctx, reply: IntakeReply): Decision {
  if (reply.kind !== "route") return reply;
  const error = checkRoute(reply.route, ctx.use(caps.pipelines).list(), ctx.quest.pipeline);
  return error === null ? reply : { kind: "invalid", error };
}

async function decide(ctx: Ctx, prompt: string): Promise<Decision> {
  const agents = ctx.use(caps.agents);
  const agent = ctx.with.agent;
  let reply = verify(ctx, parseIntakeReply((await agents.run({ agent, prompt, session: "intake" })).text));
  for (let i = 0; i < ctx.with.retries && reply.kind === "invalid"; i++) {
    reply = verify(ctx, parseIntakeReply((await agents.run({ agent, prompt: retryPrompt(reply.error), session: "intake" })).text));
  }
  return reply;
}

function ask(ctx: Ctx, body: string): void {
  ctx.use(caps.facts).set("intake.state", "asking");
  ctx.use(caps.facts).set("plan.state", "asking");
  ctx.use(caps.facts).set("plan.questions", body);
  ctx.use(caps.facts).set("intake.questionRounds", num(ctx.facts.get("intake.questionRounds")) + 1);
  ctx.use(caps.human).pauseClock();
  ctx.use(caps.human).hint({ status: "awaiting_answers", lane: "needs_you" });
  ctx.use(caps.events).record("intake_questions", body);
}

function routeText(route: Route): string {
  return `routed to ${route.pipeline}`;
}

function routed(ctx: Ctx, route: Route): string {
  ctx.use(caps.facts).set("intake.state", "routed");
  ctx.use(caps.facts).set("intake.route", route);
  ctx.use(caps.facts).remove("plan.state");
  ctx.use(caps.facts).remove("plan.questions");
  const text = routeText(route);
  ctx.use(caps.events).record("intake_routed", `${text}\n\n${route.prompt}`);
  return text;
}

function routeOutputs(ctx: Ctx, route: Route) {
  return { pipeline: route.pipeline, title: route.title, prompt: route.prompt, facts: originFacts(ctx) };
}

function savedRoute(ctx: Ctx): Route | undefined {
  const saved = ctx.facts.get("intake.route");
  if (typeof saved !== "object" || saved === null) return undefined;
  const pipeline = str(Reflect.get(saved, "pipeline"));
  const prompt = str(Reflect.get(saved, "prompt"));
  if (pipeline === undefined || prompt === undefined) return undefined;
  return { pipeline, title: str(Reflect.get(saved, "title")) ?? "", prompt };
}

async function run(ctx: Ctx) {
  const state = stateOf(ctx);
  const known = state === "routed" ? savedRoute(ctx) : undefined;
  if (known !== undefined) return outcome("success", str(ctx.facts.get("intake.routed")) ?? routeText(known), routeOutputs(ctx, known));
  originFacts(ctx);
  const input = state === "answered" ? str(ctx.facts.get("intake.input")) : undefined;
  const request = intakePrompt({
    mode: modeOf(ctx),
    request: ctx.quest.prompt,
    pipelines: ctx.use(caps.pipelines).list(),
    self: ctx.quest.pipeline,
    general: ctx.with.general,
  });
  const human = ctx.use(caps.human);
  let reply = await decide(ctx, input ?? request);
  if (await human.bail()) return outcome("halt");
  if (reply.kind === "questions" && num(ctx.facts.get("intake.questionRounds")) >= ctx.with.maxQuestionRounds) {
    reply = await decide(ctx, finalizePrompt());
    if (await human.bail()) return outcome("halt");
  }
  switch (reply.kind) {
    case "invalid":
      return outcome("fail", `orchestrator reply rejected: ${reply.error}`);
    case "questions":
      ask(ctx, reply.body);
      await ctx.use(caps.channels).send({ kind: "question", text: reply.body, actions: ["accept", "stop"] });
      return outcome("halt", "awaiting answers");
    case "route": {
      const text = routed(ctx, reply.route);
      ctx.use(caps.facts).set("intake.routed", text);
      return outcome("success", text, routeOutputs(ctx, reply.route));
    }
  }
}

function answer(ctx: Ctx, text: string) {
  if (stateOf(ctx) !== "asking") return { handled: false, error: "quest is not waiting for answers" };
  const expanded = expandAnswers(parseQuestions(str(ctx.facts.get("plan.questions")) ?? ""), text);
  ctx.use(caps.facts).set("intake.state", "answered");
  ctx.use(caps.facts).set("intake.input", `Answers from the requester:\n${expanded}\n\nReply with Form 1 or Form 2.`);
  ctx.use(caps.facts).remove("plan.state");
  ctx.use(caps.human).hint(null);
  ctx.use(caps.human).resumeClock();
  ctx.use(caps.events).record("intake_answers", expanded);
  return { handled: true, rerun: true };
}

async function signal(ctx: Ctx, s: StepSignal) {
  switch (s.kind) {
    case "message":
      return await answer(ctx, s.text);
    case "decide":
      if (s.choice === "accept") return await answer(ctx, "yes all");
      if (s.choice === "answer") return await answer(ctx, s.note ?? "");
      return { handled: false, error: "the orchestrator only takes answers" };
  }
}

export const routeAction = defineAction({
  id: "intake.route",
  options: OptionsSchema,
  outputs: OutputsSchema,
  requires: [caps.agents, caps.human, caps.events, caps.channels, caps.pipelines, caps.facts],
  run,
  signal,
});
