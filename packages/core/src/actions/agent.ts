import { caps, defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../engine/kernel-cap.js";
import { ConfigError, PolicyError } from "../fsm/errors.js";
import { AgentOptionsSchema, AgentOutputsSchema } from "../registry/action-options.js";
import { jsonSchema } from "./json-schema.js";

const OUTPUT_LIMIT = 2000;

function promptOf(
  ctx: { input: { prompt: string } | undefined; quest: { sessionId: string | null } },
  write: boolean,
  base: string,
): string {
  if (ctx.input === undefined) return base;
  return write && ctx.quest.sessionId !== null ? ctx.input.prompt : `${base}\n\n${ctx.input.prompt}`;
}

function finishAgent(
  ctx: { with: { outputs?: Record<string, unknown> | undefined; verdict?: string | undefined } },
  id: string,
  name: string | undefined,
  text: string,
) {
  if (ctx.with.outputs !== undefined) {
    try {
      const outputs: unknown = JSON.parse(text);
      return outcome("success", text.slice(0, OUTPUT_LIMIT), jsonSchema(ctx.with.outputs).parse(outputs));
    } catch (error) {
      throw new PolicyError(`invalid structured agent output: ${error instanceof Error ? error.message : String(error)}`, false);
    }
  }
  const { verdict } = ctx.with;
  if (verdict === undefined) return outcome("success", text.slice(0, OUTPUT_LIMIT), { text });
  if (new RegExp(verdict, "i").test(text)) return outcome("success", `${name ?? id} approved`, { text, approved: true });
  return outcome("revise", text, { text, approved: false });
}

export const agentAction = defineAction({
  id: "agent",
  options: AgentOptionsSchema,
  outputs: AgentOutputsSchema,
  requires: [caps.agents, caps.human, kernel],
  parallelSafe: (options, view) => view.agent(options.agent)?.permissions.workspace === "read",
  async run(ctx) {
    const agents = ctx.use(caps.agents);
    const info = agents.info(ctx.with.agent);
    if (info === undefined) throw new ConfigError(`unknown agent ${ctx.with.agent}`);
    const write = info.permissions.workspace === "write";
    const prompt = promptOf(ctx, write, ctx.with.prompt);
    const { skills, tools, mcps } = ctx.with;
    const fallback = ctx.with.checkpoint ?? `quest: ${ctx.step.id}`;
    const override = ctx.input?.checkpoint;
    const message = override === undefined ? fallback : await ctx.use(kernel).render(override);
    const checkpoint = write ? message : undefined;
    const { text } = await agents.run({
      agent: info.id,
      prompt,
      skills,
      tools,
      mcps,
      ...(checkpoint === undefined ? {} : { checkpoint }),
      ...(ctx.with.outputs === undefined ? {} : { outputSchema: ctx.with.outputs }),
    });
    if (await ctx.use(caps.human).bail()) return outcome("halt");
    return finishAgent(ctx, info.id, info.name, text);
  },
});
