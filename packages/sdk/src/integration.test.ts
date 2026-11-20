import { expect, test } from "bun:test";
import { z } from "zod";
import type { Ports } from "./port-types.js";
import { API_VERSION, defineProbe, defineWebhookParser } from "./integration.js";

test("probes validate options and config before running", async () => {
  const probe = defineProbe({
    schema: z.object({ id: z.string() }),
    config: z.object({ token: z.string() }),
    run: async (ctx) => [{ name: "x.seen", payload: { id: ctx.options.id, token: ctx.config.token } }],
  });
  const base = { ports: {} as Ports, env: () => undefined, repoPath: undefined, quest: undefined, now: 0 };
  expect(await probe.run({ ...base, options: { id: "a" }, config: { token: "t" } })).toEqual([
    { name: "x.seen", payload: { id: "a", token: "t" } },
  ]);
  expect(() => probe.run({ ...base, options: {}, config: { token: "t" } })).toThrow();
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
