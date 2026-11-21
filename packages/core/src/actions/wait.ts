import { defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../engine/kernel-cap.js";
import { WaitOptionsSchema, WaitOutputsSchema, WaitResolveOptionsSchema } from "../registry/action-options.js";
import { z } from "zod";

export const waitAction = defineAction({
  id: "wait",
  options: WaitOptionsSchema,
  outputs: WaitOutputsSchema,
  requires: [kernel],
  run(ctx) {
    if (ctx.use(kernel).finished()) return Promise.resolve(outcome("halt"));
    const names = [...new Set(ctx.with.triggers.flatMap((trigger) => [trigger.when].flat()))];
    return Promise.resolve(outcome("wait", `waiting for ${names.join(", ")}`));
  },
});

export const waitResolveAction = defineAction({
  id: "wait.resolve",
  options: WaitResolveOptionsSchema,
  outputs: z.object({}).strict(),
  requires: [kernel],
  run(ctx) {
    ctx.use(kernel).waiting.resolve(ctx.with.outcome);
    return Promise.resolve(outcome("success"));
  },
});
