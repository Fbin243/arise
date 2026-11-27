import { expect, test } from "bun:test";
import { catalogMessageCost, parseModelCatalog } from "./models-catalog.js";

const cost = {
  input: 2,
  output: 10,
  cache_read: 0.1,
  cache_write: 2.5,
  tiers: [{ input: 4, output: 15, cache_read: 0.2, cache_write: 5, tier: { type: "context", size: 272000 } }],
};
const rates = parseModelCatalog({ openai: { models: { m: { cost }, unpriced: {} } } });
const item = {
  type: "assistant",
  model: { providerID: "openai", id: "m#medium" },
  cost: 0,
  tokens: { input: 1000, output: 100, reasoning: 20, cache: { read: 2000, write: 100 } },
};

test("normalizes provider/model prices and prices all token categories", () => {
  expect(rates).toHaveLength(1);
  expect(catalogMessageCost(item, rates)).toBeCloseTo(0.00365);
  expect(catalogMessageCost({ ...item, cost: 2 }, [])).toBe(2);
  expect(catalogMessageCost({ ...item, model: { providerID: "other", id: "m" } }, rates)).toBeUndefined();
  expect(catalogMessageCost({}, rates)).toBeUndefined();
});

test("uses explicit context tiers per message including cached context", () => {
  expect(catalogMessageCost({ ...item, tokens: { ...item.tokens, input: 272000, cache: { read: 0, write: 0 } } }, rates)).toBeCloseTo(
    0.5452,
  );
  expect(catalogMessageCost({ ...item, tokens: { ...item.tokens, input: 272000, cache: { read: 1, write: 0 } } }, rates)).toBeCloseTo(
    1.0898002,
  );
  const partial = parseModelCatalog({ openai: { models: { m: { cost: { input: 2, output: 10 } } } } });
  expect(catalogMessageCost(item, partial)).toBeUndefined();
  expect(catalogMessageCost({ ...item, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } }, [])).toBe(0);
});

test("rejects empty, negative, malformed and unsupported tier catalogs", () => {
  expect(() => parseModelCatalog({})).toThrow();
  expect(() => parseModelCatalog({ p: { models: { m: { cost: { input: -1, output: 1 } } } } })).toThrow();
  expect(() =>
    parseModelCatalog({ p: { models: { m: { cost: { ...cost, tiers: [{ tier: { type: "unknown", size: 1 } }] } } } } }),
  ).toThrow();
});
