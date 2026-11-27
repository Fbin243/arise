import { expect, test } from "bun:test";
import { officialMessageCost, officialSessionCost } from "./pricing.js";

const item = {
  type: "assistant",
  model: { providerID: "openai", id: "gpt-6.1-sol" },
  cost: 0,
  tokens: { input: 1000, output: 100, reasoning: 20, cache: { read: 2000, write: 0 } },
};

test("prices zero-cost subscription usage at official Standard API rates including cached input", () => {
  expect(officialMessageCost(item)).toBeCloseTo(0.0034);
  expect(officialMessageCost({ ...item, cost: 0.7 })).toBe(0.7);
  expect(officialMessageCost({ ...item, model: { ...item.model, id: "gpt-6.1-sol#medium" } })).toBeCloseTo(0.0034);
});

test("uses per-request long context rates and never guesses unknown prices", () => {
  expect(officialMessageCost({ ...item, tokens: { ...item.tokens, input: 272001 } })).toBeCloseTo(1.090204);
  expect(officialMessageCost({ ...item, model: { ...item.model, id: "unknown" } })).toBeUndefined();
  expect(officialMessageCost({ ...item, tokens: { ...item.tokens, cache: { read: 0, write: 10 } } })).toBeUndefined();
});

test("paginates complete usage and fails explicitly for unpriced usage", async () => {
  const host = {
    message: { list: async ({ cursor }: { cursor?: string }) => ({ data: [item], cursor: { next: cursor ? null : "next" } }) },
  };
  expect(await officialSessionCost(host, "s")).toBeCloseTo(0.0068);
  const unknown = { message: { list: async () => ({ data: [{ ...item, model: { providerID: "other", id: "unknown" } }], cursor: {} }) } };
  await expect(officialSessionCost(unknown, "s")).rejects.toThrow("Token cost unavailable");
});
