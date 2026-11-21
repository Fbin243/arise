import { defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../engine/kernel-cap.js";
import { CallOptionsSchema, CallOutputsSchema } from "../registry/action-options.js";

export const callAction = defineAction({
  id: "pipeline.call",
  options: CallOptionsSchema,
  outputs: CallOutputsSchema,
  requires: [kernel],
  parallelSafe: true,
  async run(ctx) {
    const { pipeline, repo, prompt, facts, labels, result } = ctx.with;
    const call = await ctx.use(kernel).calls.ensure({ pipeline, prompt, facts, labels, repo, result });
    const short = call.questId.slice(0, 8);
    switch (call.state) {
      case "running":
        return outcome("wait", `waiting for ${pipeline} quest ${short}`);
      case "failed":
        return outcome("fail", call.detail);
      case "done":
        return outcome(
          "success",
          `${pipeline} quest ${short} completed`,
          CallOutputsSchema.parse({ questId: call.questId, steps: call.steps, result: call.result }),
        );
    }
  },
});
