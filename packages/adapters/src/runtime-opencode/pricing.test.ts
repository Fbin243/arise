import { expect, test } from "bun:test";
import { createModelsPricing } from "../models-pricing.js";
import { sessionCost } from "./pricing.js";

const item = {
  type: "assistant",
  model: { providerID: "openai", id: "m" },
  cost: 0,
  tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
};

test("never combines cursor with order when collecting session usage", async () => {
  const calls: { sessionID: string; limit: number; cursor?: string; order?: string }[] = [];
  const host = {
    message: {
      list: async (input: { sessionID: string; limit: number; cursor?: string; order?: string }) => {
        calls.push(input);
        if (input.cursor && input.order) throw new Error("Cursor cannot be combined with order");
        return { data: [item], cursor: { next: input.cursor ? null : "next" } };
      },
    },
  };
  expect(await sessionCost(host, "s", async () => 0.0034)).toBeCloseTo(0.0068);
  expect(calls).toEqual([
    { sessionID: "s", order: "asc", limit: 200 },
    { sessionID: "s", cursor: "next", limit: 200 },
  ]);
});

test("preserves native costs, skips non-assistant messages and rejects unknown pricing", async () => {
  const host = { message: { list: async () => ({ data: [{ type: "user" }, { ...item, cost: 0.7 }], cursor: {} }) } };
  expect(await sessionCost(host, "s", async () => undefined)).toBe(0.7);
  host.message.list = async () => ({ data: [item], cursor: {} });
  await expect(sessionCost(host, "s", async () => undefined)).rejects.toThrow("Token cost unavailable");
});

test("rejects repeated pagination cursors", async () => {
  const host = { message: { list: async () => ({ data: [], cursor: { next: "same" } }) } };
  await expect(sessionCost(host, "s", async () => 0)).rejects.toThrow("repeated");
});

test("preserves reported native costs when optional token usage is absent", async () => {
  const host = { message: { list: async () => ({ data: [{ type: "assistant", cost: 0.7 }], cursor: {} }) } };
  expect(
    await sessionCost(host, "s", async () => {
      throw new Error("native costs must not need catalog prices");
    }),
  ).toBe(0.7);
});

test("identifies the unpriced model and distinguishes missing usage from missing rates", async () => {
  const host = { message: { list: async (): Promise<{ data: unknown[]; cursor: object }> => ({ data: [item], cursor: {} }) } };
  await expect(sessionCost(host, "s", async () => undefined)).rejects.toThrow("openai/m: missing models.dev rates");
  host.message.list = async () => ({ data: [{ ...item, tokens: "invalid" }], cursor: {} });
  await expect(sessionCost(host, "s", async () => undefined)).rejects.toThrow("openai/m: unsupported usage (tokens)");
  host.message.list = async () => ({ data: [{ type: "assistant", tokens: {} }], cursor: {} });
  await expect(sessionCost(host, "s", async () => undefined)).rejects.toThrow("unknown model: unsupported usage (model, tokens.input");
});

test("skips missing usage throughout paginated history but preserves reported native costs", async () => {
  const unmetered = { type: "assistant", model: item.model, content: [], time: { created: 1, completed: 2 } };
  const priced: unknown[] = [];
  const host = {
    message: {
      list: async (input: { cursor?: string }) => ({
        data: input.cursor
          ? [item, { ...unmetered, tokens: null, finish: "error", error: { type: "aborted" } }, { ...unmetered, cost: 0.7 }]
          : [unmetered, { ...unmetered, cost: 0, finish: "stop" }, { type: "user" }, item],
        cursor: { next: input.cursor ? null : "next" },
      }),
    },
  };
  const total = await sessionCost(host, "s", async (value) => {
    priced.push(value);
    return 0.0034;
  });
  expect(total).toBeCloseTo(0.7068);
  expect(priced).toEqual([item, item]);
  expect(
    await sessionCost({ message: { list: async () => ({ data: [unmetered], cursor: {} }) } }, "s", async () => {
      throw new Error("missing usage must not require prices");
    }),
  ).toBe(0);
});

test("collects native Claude session costs using only the persisted Anthropic catalog", async () => {
  const pricing = createModelsPricing(
    {
      get: () => ({
        source: "https://models.dev/api.json",
        fetchedAt: Date.now(),
        payload: [{ provider: "anthropic", model: "claude-opus-4-6", cost: { input: 5, output: 25, cache_read: 0.5 } }],
      }),
      put: () => {
        throw new Error("the fresh snapshot must not be overwritten");
      },
    },
    {
      request: Object.assign(
        async () => {
          throw new Error("persisted rates must not require a network request");
        },
        { preconnect: fetch.preconnect },
      ),
    },
  );
  const native = {
    ...item,
    model: { providerID: "claude-agent", id: "claude-opus-4-6#high" },
    tokens: { input: 1000, output: 100, reasoning: 0, cache: { read: 2000, write: 0 } },
  };
  const host = { message: { list: async () => ({ data: [native, { type: "assistant", cost: 0.01 }], cursor: {} }) } };
  expect(await sessionCost(host, "s", pricing.messageCost)).toBeCloseTo(0.0185);
});
