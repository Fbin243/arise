import { defineStep, outcome, z } from "@arise/sdk";
import type { CodeConfig } from "./config.js";

const OptionsSchema = z.object({
  commands: z.array(z.object({ name: z.string(), run: z.string(), serial: z.boolean().default(false) })).optional(),
});

export const verifyStep = defineStep<z.infer<typeof OptionsSchema>, CodeConfig>({
  schema: OptionsSchema,
  parallelSafe: true,
  async run(ctx) {
    const commands = ctx.options.commands ?? ctx.config.verify.commands;
    const r = await ctx.ports.shell.run(ctx.dir(), commands);
    ctx.facts.set("verify.ok", r.ok);
    ctx.facts.set("verify.summary", r.summary);
    ctx.event(r.ok ? "verify_pass" : "verify_fail", r.summary);
    return outcome(r.ok ? "success" : "fail", r.summary);
  },
});
