import { caps, defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../exec/kernel-cap.js";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { AgentOptionsSchema, AgentOutputsSchema } from "../registry/action-options.js";
import { jsonSchema } from "./json-schema.js";
import { outputValidator } from "../runtime/result.js";
import type { AgentRunOutput } from "@arise/sdk/plugin";

const OUTPUT_LIMIT = 2000;

function promptOf(
  ctx: { input: { prompt: string } | undefined },
  write: boolean,
  base: string,
  sessionId: string | null | undefined,
): string {
  if (ctx.input === undefined) return base;
  return write && sessionId != null ? ctx.input.prompt : `${base}\n\n${ctx.input.prompt}`;
}

function finishAgent(ctx: { with: { outputs?: Record<string, unknown> | undefined } }, result: AgentRunOutput) {
  const { text, output } = result;
  if (ctx.with.outputs === undefined) return outcome("success", text.slice(0, OUTPUT_LIMIT), { text });
  try {
    if (output === undefined) throw new Error("runtime did not return a validated structured value");
    return outcome("success", text.slice(0, OUTPUT_LIMIT), jsonSchema(ctx.with.outputs).parse(output));
  } catch (error) {
    throw new PolicyError(`invalid structured agent output: ${error instanceof Error ? error.message : String(error)}`, false);
  }
}

export const agentAction = defineAction({
  id: "agent",
  options: AgentOptionsSchema,
  outputs: AgentOutputsSchema,
  requires: [caps.agents, caps.human, kernel],
  parallelSafe: (options, view) => view.agent(options.agent)?.permissions.workspace === "read",
  async run(ctx) {
    outputValidator(ctx.with.outputs);
    const agents = ctx.use(caps.agents);
    const info = agents.info(ctx.with.agent);
    if (info === undefined) throw new ConfigError(`unknown agent ${ctx.with.agent}`);
    const write = info.permissions.workspace === "write";
    const sessionId = ctx.with.session === undefined ? ctx.quest.sessionId : ctx.use(kernel).session(info.id, ctx.with.session);
    const prompt = promptOf(ctx, write, ctx.with.prompt, sessionId);
    const { skills, tools, mcps } = ctx.with;
    const fallback = ctx.with.checkpoint ?? `quest: ${ctx.step.id}`;
    const override = ctx.input?.checkpoint;
    const message = override === undefined ? fallback : await ctx.use(kernel).render(override);
    const checkpoint = write ? message : undefined;
    const result = await agents.run({
      agent: info.id,
      ...(ctx.with.session === undefined ? {} : { session: ctx.with.session }),
      prompt,
      skills,
      tools,
      mcps,
      ...(checkpoint === undefined ? {} : { checkpoint }),
      ...(ctx.with.outputs === undefined ? {} : { outputSchema: ctx.with.outputs }),
    });
    if (await ctx.use(caps.human).bail()) return outcome("halt");
    return finishAgent(ctx, result);
  },
});
