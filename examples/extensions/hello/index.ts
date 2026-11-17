import { API_VERSION, defineExtension, defineProbe, defineStep, outcome, z } from "@arise/sdk";

const Config = z.object({ greeting: z.string().default("hello") });
type Config = z.infer<typeof Config>;

const Say = z.object({ to: z.string().default("world") });

export const extension = defineExtension<Config>({
  id: "hello",
  apiVersion: API_VERSION,
  description: "Minimal example extension",
  configSchema: Config,
  events: {
    "hello.greeted": z.object({ to: z.string() }),
  },
  steps: {
    "hello.say": defineStep<z.infer<typeof Say>, Config>({
      schema: Say,
      async run(ctx) {
        const text = `${ctx.config.greeting} ${ctx.options.to}`;
        ctx.facts.set("hello.last", text);
        ctx.emit("hello.greeted", { to: ctx.options.to });
        await ctx.notify({ kind: "info", text });
        return outcome("success", text);
      },
    }),
  },
  probes: {
    "hello.ping": defineProbe({
      schema: z.object({ to: z.string() }),
      async run(ctx) {
        return [{ name: "hello.greeted", payload: { to: ctx.options.to }, key: `ping:${String(ctx.now)}` }];
      },
    }),
  },
});
