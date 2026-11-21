import { caps, defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../engine/kernel-cap.js";
import { TextOptionsSchema, TextOutputsSchema } from "../registry/action-options.js";

export const notifyAction = defineAction({
  id: "channel.send",
  options: TextOptionsSchema,
  outputs: TextOutputsSchema,
  requires: [caps.channels, kernel],
  parallelSafe: true,
  async run(ctx) {
    const text = ctx.with.message ?? ctx.step.id;
    await ctx
      .use(caps.channels)
      .send({ kind: ctx.with.kind, text, ...(ctx.with.deliver === undefined ? {} : { deliver: ctx.with.deliver }) });
    return outcome("success", text, { text });
  },
});
