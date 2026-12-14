import { expect, test } from "bun:test";
import { CatalogRatesSchema, catalogMessageBreakdown, catalogMessageCost, parseModelCatalog } from "./models-catalog.js";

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

test("itemizes unrounded token costs and sums each category exactly once", () => {
  const detail = catalogMessageBreakdown(item, rates);
  expect(detail).toEqual({
    input: 0.002,
    output: 0.001,
    reasoning: 0.0002,
    cacheRead: 0.0002,
    cacheWrite: 0.00025,
    total: 0.002 + 0.001 + 0.0002 + 0.0002 + 0.00025,
  });
  expect(catalogMessageCost(item, rates)).toBe(detail?.total);
  const above = { ...item, tokens: { ...item.tokens, input: 272000, cache: { read: 1, write: 100 } } };
  expect(catalogMessageBreakdown(above, rates)).toEqual({
    input: 1.088,
    output: 0.0015,
    reasoning: 0.0003,
    cacheRead: 0.2 / 1_000_000,
    cacheWrite: 0.0005,
    total: 1.088 + 0.0015 + 0.0003 + 0.0000002 + 0.0005,
  });
  expect(catalogMessageBreakdown({}, rates)).toBeUndefined();
  expect(catalogMessageBreakdown(item, [])).toBeUndefined();
  const partial = parseModelCatalog({ openai: { models: { m: { cost: { input: 2, output: 10 } } } } });
  expect(catalogMessageBreakdown(item, partial)).toBeUndefined();
  const noWrite = parseModelCatalog({ openai: { models: { m: { cost: { input: 2, output: 10, cache_read: 0.1 } } } } });
  expect(catalogMessageBreakdown(item, noWrite)).toBeUndefined();
  expect(catalogMessageBreakdown({ ...item, tokens: { ...item.tokens, cache: { read: 0, write: 0 } } }, partial)).toEqual({
    input: 0.002,
    output: 0.001,
    reasoning: 0.0002,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0.0032,
  });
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

test("prices native Claude messages against the same Anthropic model without crossing unrelated providers", () => {
  const catalog = parseModelCatalog({ anthropic: { models: { "claude-opus-4-6": { cost } } } });
  const native = { ...item, model: { providerID: "claude-agent", id: "claude-opus-4-6#high" } };
  expect(catalogMessageCost(native, catalog)).toBeCloseTo(0.00365);
  expect(catalogMessageCost({ ...native, model: { providerID: "other", id: "claude-opus-4-6" } }, catalog)).toBeUndefined();
  expect(catalogMessageCost({ ...native, model: { providerID: "claude-agent", id: "claude-opus-5" } }, catalog)).toBeUndefined();
  const explicit = parseModelCatalog({ "claude-agent": { models: { "claude-opus-4-6": { cost: { ...cost, input: 0 } } } } });
  expect(catalogMessageCost(native, [...catalog, ...explicit])).toBeCloseTo(0.00165);
});

test("prices Claude aliases and context-size ids against the latest matching Anthropic model", () => {
  const price = (input: number) => ({ ...cost, input, tiers: [] });
  const catalog = parseModelCatalog({
    anthropic: {
      models: {
        "claude-sonnet-4-6": { release_date: "2026-02-17", cost: price(3) },
        "claude-sonnet-5": { release_date: "2026-06-29", cost: price(9) },
        "claude-sonnet-5-5": { release_date: "2026-09-28", cost: price(2) },
        "claude-sonnet-5-5-20260928": { release_date: "2026-10-01", cost: price(7) },
        "claude-fable-5": { release_date: "2026-06-07", cost: price(1) },
        "claude-opus-5": { release_date: "2026-07-24", cost: price(5) },
      },
    },
  });
  const priceOf = (id: string) => catalogMessageBreakdown({ ...item, model: { providerID: "claude-agent", id } }, catalog)?.input;
  expect(priceOf("sonnet")).toBeCloseTo(0.002);
  expect(priceOf("sonnet#high")).toBeCloseTo(0.002);
  expect(priceOf("claude-fable-5[1m]")).toBeCloseTo(0.001);
  expect(priceOf("opus[1m]")).toBeCloseTo(0.005);
  expect(priceOf("haiku")).toBeUndefined();
  expect(priceOf("claude-sonnet-9")).toBeUndefined();
  expect(catalogMessageBreakdown({ ...item, model: { providerID: "other", id: "sonnet" } }, catalog)).toBeUndefined();
});

test("uses positive native costs without requiring optional token usage or model metadata", () => {
  expect(catalogMessageCost({ type: "assistant", cost: 0.7 }, [])).toBe(0.7);
  expect(catalogMessageCost({ type: "assistant", cost: 0.7, tokens: null }, [])).toBe(0.7);
  expect(catalogMessageCost({ type: "user", cost: 0.7 }, [])).toBeUndefined();
  expect(catalogMessageCost({ type: "assistant", cost: 0 }, [])).toBeUndefined();
  expect(catalogMessageCost({ type: "assistant", cost: Number.POSITIVE_INFINITY }, [])).toBeUndefined();
});

test("keeps reported release dates while supporting legacy and malformed date metadata", () => {
  const dated = parseModelCatalog({
    p: {
      models: {
        current: { release_date: "2026-11-20", cost },
        leap: { release_date: "2024-02-29", cost },
        unknown: { cost },
        invalid: { release_date: "2026-02-30", cost },
        empty: { release_date: "", cost },
        malformed: { release_date: 2026, cost },
      },
    },
  });
  expect(dated.map((row) => row.release_date)).toEqual(["2026-11-20", "2024-02-29", undefined, undefined, undefined, undefined]);
  expect(CatalogRatesSchema.parse(dated).map((row) => row.release_date)).toEqual(dated.map((row) => row.release_date));
  expect(CatalogRatesSchema.parse(rates)).toEqual(rates);
  expect(catalogMessageCost(item, rates)).toBeCloseTo(0.00365);
});
