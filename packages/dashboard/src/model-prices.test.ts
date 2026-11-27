import { expect, test } from "bun:test";
import type { Model } from "./api";
import { basePrice, catalogModels, filterPrices, formatPrice, type PriceModel } from "./model-prices";

const models: Model[] = [
  { ref: "p/z", provider: "p", name: "Zeta", prices: [{ input: 0, output: 10, cache: { read: 0, write: 1 } }] },
  { ref: "q/a", provider: "q", name: "Alpha", prices: [{ input: 2, output: 3, cache: { read: 0.2, write: 2.5 } }] },
  { ref: "p/b", provider: "p", name: "Beta" },
];

test("formats zero, fractional and missing prices without rounding low rates to zero", () => {
  expect(formatPrice(0)).toBe("$0");
  expect(formatPrice(0.00001)).toBe("$0.00001");
  expect(formatPrice(2.5)).toBe("$2.5");
  expect(formatPrice(1000)).toBe("$1,000");
  for (const value of [undefined, NaN, Infinity, -1]) expect(formatPrice(value)).toBe("-");
});

test("searches model names and references and filters exact providers", () => {
  expect(filterPrices(models, "alpha", "", "name").map((model) => model.ref)).toEqual(["q/a"]);
  expect(filterPrices(models, "p/", "p", "name").map((model) => model.ref)).toEqual(["p/b", "p/z"]);
  expect(filterPrices(models, "missing", "", "name")).toEqual([]);
  expect(filterPrices(models, "", "q", "name").map((model) => model.ref)).toEqual(["q/a"]);
});

test("sorts by base prices with unknown rates last and leaves the catalog unchanged", () => {
  expect(filterPrices(models, "", "", "input").map((model) => model.name)).toEqual(["Zeta", "Alpha", "Beta"]);
  expect(filterPrices(models, "", "", "output").map((model) => model.name)).toEqual(["Alpha", "Zeta", "Beta"]);
  expect(filterPrices(models, "", "", "name").map((model) => model.name)).toEqual(["Alpha", "Beta", "Zeta"]);
  expect(models[0]?.name).toBe("Zeta");
});

test("does not use context-tier pricing as the base rate", () => {
  const tier = { input: 6, output: 20, cache: { read: 1, write: 7 }, tier: { type: "context" as const, size: 200_000 } };
  const model: Model = { ref: "p/m", provider: "p", name: "M", prices: [tier] };
  expect(basePrice(model)).toBeUndefined();
  expect(basePrice({ ...model, prices: [tier, { input: 3, output: 10, cache: { read: 0.5, write: 4 } }] })?.input).toBe(3);
  expect(basePrice({ ...model, prices: [] })).toBeUndefined();
  expect(filterPrices([model, ...models], "", "", "input").map((item) => item.name)).toEqual(["Zeta", "Alpha", "Beta", "M"]);
});

test("saved catalog models keep all providers, missing cache prices and inherited context tiers", () => {
  const rates = [{
    provider: "not-enabled", model: "fixture", release_date: "2026-11-20", cost: {
      input: 1, output: 2, cache_read: 0,
      tiers: [
        { tier: { type: "context" as const, size: 400_000 }, output: 8 },
        { tier: { type: "context" as const, size: 200_000 }, input: 4, cache_write: 5 },
      ],
    },
  }];
  const [model] = catalogModels(rates);
  expect(model?.ref).toBe("not-enabled/fixture");
  expect(model?.releaseDate).toBe("2026-11-20");
  expect(model?.prices).toEqual([
    { input: 1, output: 2, cache: { read: 0, write: undefined } },
    { tier: { type: "context", size: 200_000 }, input: 4, output: 2, cache: { read: 0, write: 5 } },
    { tier: { type: "context", size: 400_000 }, input: 4, output: 8, cache: { read: 0, write: 5 } },
  ]);
  expect(rates[0]?.cost.tiers[0]?.tier.size).toBe(400_000);
  expect(catalogModels([])).toEqual([]);
});

test("sorts newest release first with undated models last and stable name and provider ties", () => {
  const dated: PriceModel[] = [
    { ref: "p/z", provider: "p", name: "Zeta", releaseDate: "2026-11-20" },
    { ref: "q/a", provider: "q", name: "Alpha", releaseDate: "2026-11-20" },
    { ref: "p/a", provider: "p", name: "Alpha", releaseDate: "2026-11-20" },
    { ref: "p/old", provider: "p", name: "Older", releaseDate: "2025-12-31" },
    { ref: "p/b", provider: "p", name: "Beta" },
    { ref: "p/aa", provider: "p", name: "Aardvark" },
  ];
  expect(filterPrices(dated, "", "", "release").map((model) => model.ref)).toEqual(["p/a", "q/a", "p/z", "p/old", "p/aa", "p/b"]);
  expect(filterPrices(dated, "", "p", "release").map((model) => model.ref)).toEqual(["p/a", "p/z", "p/old", "p/aa", "p/b"]);
  expect(filterPrices(dated, "alpha", "", "release").map((model) => model.ref)).toEqual(["p/a", "q/a"]);
  expect(dated[0]?.ref).toBe("p/z");
  expect(catalogModels([{ provider: "p", model: "legacy", cost: { input: 1, output: 2, tiers: [] } }])[0]?.releaseDate).toBeUndefined();
});
