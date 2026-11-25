import { caps, defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../exec/kernel-cap.js";
import { z } from "zod";

export const emitAction = defineAction({
  id: "event.emit",
  options: z.object({ event: z.string().min(1), payload: z.record(z.unknown()).default({}), key: z.string().optional() }).strict(),
  outputs: z.object({ emitted: z.boolean() }),
  requires: [caps.events],
  parallelSafe: true,
  run(ctx) {
    const { event, payload, key } = ctx.with;
    const emitted = ctx.use(caps.events).emit(event, payload, key === undefined ? undefined : { key });
    return Promise.resolve(outcome("success", event, { emitted }));
  },
});

export const factsAction = defineAction({
  id: "facts.set",
  options: z.object({ values: z.record(z.unknown()) }).strict(),
  outputs: z.object({ keys: z.array(z.string()) }),
  requires: [caps.facts],
  parallelSafe: true,
  run(ctx) {
    const facts = ctx.use(caps.facts);
    for (const [key, value] of Object.entries(ctx.with.values)) facts.set(key, value);
    return Promise.resolve(outcome("success", "", { keys: Object.keys(ctx.with.values) }));
  },
});

export const cronRunAction = defineAction({
  id: "cron.run",
  options: z.object({ cron: z.string().min(1) }).strict(),
  outputs: z.object({ cron: z.string() }),
  requires: [kernel],
  parallelSafe: true,
  run(ctx) {
    ctx.use(kernel).triggerCron(ctx.with.cron);
    return Promise.resolve(outcome("success", ctx.with.cron, { cron: ctx.with.cron }));
  },
});

export const startAction = defineAction({
  id: "pipeline.start",
  options: z
    .object({
      pipeline: z.string().min(1).optional(),
      repo: z.string().optional(),
      prompt: z.string().default(""),
      facts: z.record(z.unknown()).default({}),
      labels: z.record(z.string()).default({}),
    })
    .strict(),
  outputs: z.object({ questId: z.string() }),
  requires: [caps.pipelines, kernel],
  parallelSafe: true,
  async run(ctx) {
    const { pipeline, repo, prompt, facts, labels } = ctx.with;
    const questId = await ctx.use(caps.pipelines).start({
      prompt,
      facts,
      labels,
      ...(pipeline === undefined ? {} : { pipeline }),
      ...(repo === undefined ? {} : { repo }),
    });
    return outcome("success", questId, { questId });
  },
});
