import { expect, test } from "bun:test";
import { z } from "zod";
import { API_VERSION, defineWebhookParser } from "./integration.js";
import { defineWatcher } from "./extensions.js";

test("watchers validate options and config before running", async () => {
  const watcher = defineWatcher({
    id: "x.look",
    options: z.object({ id: z.string() }),
    config: z.object({ token: z.string() }),
    emits: ["x.seen"],
    run: async (ctx) => ({
      events: [{ name: "x.seen", payload: { id: ctx.params.id, token: ctx.config?.token } }],
      state: ctx.state,
    }),
  });
  expect(await watcher.run({ params: { id: "a" }, state: {}, config: { token: "t" } })).toEqual({
    events: [{ name: "x.seen", payload: { id: "a", token: "t" } }],
    state: {},
  });
  expect(() => watcher.run({ params: {}, state: {}, config: { token: "t" } })).toThrow();
  expect(API_VERSION).toBe(2);
});

test("webhook parsers parse their config and keep the optional verifier", async () => {
  const verify = async () => true;
  const parser = defineWebhookParser({
    config: z.object({ prefix: z.string() }),
    verify,
    parse: async (_req, ctx) => ({ events: [{ name: `${ctx.config.prefix}.hit`, payload: {} }] }),
  });
  expect(parser.verify).toBe(verify);
  const parsed = await parser.parse(
    { headers: {}, raw: "", secret: undefined, payload: {} },
    { config: { prefix: "p" }, env: () => undefined, repos: () => [], warn: () => undefined },
  );
  expect(parsed.events[0]?.name).toBe("p.hit");
  const plain = defineWebhookParser({ parse: async () => ({ events: [] }) });
  expect(plain.verify).toBeUndefined();
});
