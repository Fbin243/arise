import { expect, test } from "bun:test";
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
