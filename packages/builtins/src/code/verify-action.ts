import { caps, defineAction, outcome, z } from "@arise/sdk";
import { CodeConfigSchema } from "./config.js";

const OptionsSchema = z.object({
  commands: z.array(z.object({ name: z.string(), run: z.string(), serial: z.boolean().default(false) })).optional(),
});

const OutputsSchema = z.object({ ok: z.boolean(), summary: z.string() });

export const verifyAction = defineAction({
  id: "code.verify",
  options: OptionsSchema,
  outputs: OutputsSchema,
  config: CodeConfigSchema,
  requires: [caps.shell, caps.events, caps.facts, caps.repo],
  parallelSafe: true,
  async run(ctx) {
    const commands = ctx.with.commands ?? ctx.config.verify.commands;
    const r = await ctx.use(caps.shell).run(commands);
    ctx.use(caps.facts).set("verify.ok", r.ok);
    ctx.use(caps.facts).set("verify.summary", r.summary);
    ctx.use(caps.events).record(r.ok ? "verify_pass" : "verify_fail", r.summary);
    return outcome(r.ok ? "success" : "fail", r.summary, { ok: r.ok, summary: r.summary });
  },
});
