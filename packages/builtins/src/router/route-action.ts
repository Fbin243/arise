import { type StepContext, type StepSignal, caps, defineAction, expandAnswers, outcome, parseQuestions, z } from "@arise/sdk";
import { type RouterReply, type Route, checkRoute, routerPrompt, parseRouterReply, retryPrompt } from "./protocol.js";

const Fields = {
  agent: z.string(),
  pipelines: z.array(z.string().min(1)).min(1),
  minConfidence: z.number().min(0).max(1),
  ask: z.boolean(),
  maxRounds: z.number().int().nonnegative(),
  mode: z.enum(["interactive", "autonomous"]),
  retries: z.number().int().nonnegative(),
};
const SettingsSchema = z.object({
  agent: Fields.agent.default("router"),
  pipelines: Fields.pipelines,
  minConfidence: Fields.minConfidence.default(0.7),
  ask: Fields.ask.default(true),
  maxRounds: Fields.maxRounds.default(3),
  mode: Fields.mode.default("interactive"),
  retries: Fields.retries.default(2),
});
const OptionsSchema = z.strictObject(Fields).partial();
const OutputsSchema = z.object({
  pipeline: z.string(),
  title: z.string(),
  prompt: z.string(),
  confidence: z.number(),
  facts: z.record(z.string(), z.unknown()),
});
type Input = StepContext<z.infer<typeof OptionsSchema>>;
type Ctx = StepContext<z.infer<typeof SettingsSchema>>;

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function num(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function record(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function context(ctx: Input): Ctx {
  return {
    ...ctx,
    with: SettingsSchema.parse({ ...record(ctx.facts.get("route.with")), ...ctx.with }),
  };
}

function stateOf(ctx: Input): string {
  return str(ctx.facts.get("router.state")) ?? "none";
}

function originFacts(ctx: Ctx): Record<string, unknown> {
  const saved = ctx.facts.get("router.facts");
  if (saved !== undefined) return record(saved);
  const own = Object.fromEntries(
    Object.entries(ctx.facts.all()).filter(([k]) => !k.startsWith("router.") && k !== "route" && k !== "route.with" && k !== "hint"),
  );
  ctx.use(caps.facts).set("router.facts", own);
  return own;
}

function allowed(ctx: Ctx) {
  return ctx
    .use(caps.pipelines)
    .list()
    .filter((p) => ctx.with.pipelines.includes(p.id));
}

function verify(ctx: Ctx, reply: RouterReply): RouterReply {
  if (reply.kind !== "route") return reply;
  const error = checkRoute(reply.route, allowed(ctx), ctx.quest.pipeline);
  return error === null ? reply : { kind: "invalid", error };
}

async function decide(ctx: Ctx, prompt: string): Promise<RouterReply> {
  const agents = ctx.use(caps.agents);
  const agent = ctx.with.agent;
  let reply = verify(ctx, parseRouterReply((await agents.run({ agent, prompt, session: "router" })).text));
  for (let i = 0; i < ctx.with.retries && reply.kind === "invalid"; i++) {
    reply = verify(ctx, parseRouterReply((await agents.run({ agent, prompt: retryPrompt(reply.error), session: "router" })).text));
  }
  return reply;
}

function ask(ctx: Ctx, body: string): void {
  ctx.use(caps.facts).set("router.state", "asking");
  ctx.use(caps.facts).set("plan.state", "asking");
  ctx.use(caps.facts).set("plan.questions", body);
  ctx.use(caps.facts).set("router.questionRounds", num(ctx.facts.get("router.questionRounds")) + 1);
  ctx.use(caps.human).pauseClock();
  ctx.use(caps.human).hint({ status: "awaiting_answers", lane: "needs_you" });
  ctx.use(caps.events).record("router_questions", body);
}

function routeOutputs(ctx: Ctx, route: Route) {
  return {
    ...route,
    facts: { ...originFacts(ctx), route: { by: "llm", confidence: route.confidence } },
  };
}

function savedRoute(ctx: Ctx): Route | undefined {
  const saved = record(ctx.facts.get("router.route"));
  const pipeline = str(saved["pipeline"]);
  const prompt = str(saved["prompt"]);
  if (pipeline === undefined || prompt === undefined || typeof saved["confidence"] !== "number") return undefined;
  return { pipeline, title: str(saved["title"]) ?? "", prompt, confidence: saved["confidence"] };
}

async function request(ctx: Ctx): Promise<RouterReply> {
  const input = stateOf(ctx) === "answered" ? str(ctx.facts.get("router.input")) : undefined;
  const reply = await decide(
    ctx,
    input ??
      routerPrompt({
        mode: ctx.with.mode,
        request: ctx.quest.prompt,
        pipelines: allowed(ctx),
        self: ctx.quest.pipeline,
      }),
  );
  if (reply.kind !== "route" || reply.route.confidence >= ctx.with.minConfidence) return reply;
  return {
    kind: "questions",
    body:
      "1. Which allowed pipeline should handle this request?\n" +
      allowed(ctx)
        .map((p, i) => `${String.fromCharCode(65 + i)}) ${p.id}`)
        .join("\n"),
  };
}

async function run(input: Input) {
  const ctx = context(input);
  const known = stateOf(ctx) === "routed" ? savedRoute(ctx) : undefined;
  if (known !== undefined) return outcome("success", `routed to ${known.pipeline}`, routeOutputs(ctx, known));
  originFacts(ctx);
  const reply = await request(ctx);
  if (await ctx.use(caps.human).bail()) return outcome("halt");
  switch (reply.kind) {
    case "invalid":
      return outcome("fail", `router reply rejected: ${reply.error}`);
    case "questions":
      if (!ctx.with.ask || ctx.with.mode === "autonomous" || num(ctx.facts.get("router.questionRounds")) >= ctx.with.maxRounds)
        return outcome("fail", "router needs clarification but questions are disabled or the question budget is exhausted");
      ask(ctx, reply.body);
      await ctx.use(caps.channels).send({ kind: "question", text: reply.body, actions: ["accept", "stop"] });
      return outcome("halt", "awaiting answers");
    case "route": {
      ctx.use(caps.facts).set("router.state", "routed");
      ctx.use(caps.facts).set("router.route", reply.route);
      ctx.use(caps.facts).remove("plan.state");
      ctx.use(caps.facts).remove("plan.questions");
      const text = `routed to ${reply.route.pipeline}`;
      ctx.use(caps.events).record("router_routed", `${text}\n\n${reply.route.prompt}`);
      return outcome("success", text, routeOutputs(ctx, reply.route));
    }
  }
}

function answer(ctx: Input, text: string) {
  if (stateOf(ctx) !== "asking") return { handled: false, error: "quest is not waiting for answers" };
  const expanded = expandAnswers(parseQuestions(str(ctx.facts.get("plan.questions")) ?? ""), text);
  ctx.use(caps.facts).set("router.state", "answered");
  ctx.use(caps.facts).set("router.input", `Answers from the requester:\n${expanded}\n\nReply with Form 1 or Form 2.`);
  ctx.use(caps.facts).remove("plan.state");
  ctx.use(caps.human).hint(null);
  ctx.use(caps.human).resumeClock();
  ctx.use(caps.events).record("router_answers", expanded);
  return { handled: true, rerun: true };
}

async function signal(ctx: Input, s: StepSignal) {
  switch (s.kind) {
    case "message":
      return await answer(ctx, s.text);
    case "decide":
      if (s.choice === "accept") return await answer(ctx, "yes all");
      if (s.choice === "answer") return await answer(ctx, s.note ?? "");
      return { handled: false, error: "the router only takes answers" };
  }
}

export const routeAction = defineAction({
  id: "router.route",
  options: OptionsSchema,
  outputs: OutputsSchema,
  requires: [caps.agents, caps.human, caps.events, caps.channels, caps.pipelines, caps.facts],
  run,
  signal,
});
