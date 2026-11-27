import type { ModelPricesView } from "./api";

const priceFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });

export type PriceSort = "release" | "name" | "input" | "output";
export interface ModelPrice {
  input: number;
  output: number;
  cache: { read?: number; write?: number };
  tier?: { type: "context"; size: number };
}

export interface PriceModel {
  ref: string;
  name: string;
  provider: string;
  releaseDate?: string;
  prices?: ModelPrice[];
}

export function catalogModels(rates: ModelPricesView["rates"]): PriceModel[] {
  return rates.map(({ provider, model, release_date, cost }) => {
    let current: ModelPrice = {
      input: cost.input, output: cost.output,
      cache: { read: cost.cache_read, write: cost.cache_write },
    };
    const prices: ModelPrice[] = [current];
    for (const adjustment of [...cost.tiers].sort((a, b) => a.tier.size - b.tier.size)) {
      current = {
        tier: adjustment.tier,
        input: adjustment.input ?? current.input,
        output: adjustment.output ?? current.output,
        cache: {
          read: adjustment.cache_read ?? current.cache.read,
          write: adjustment.cache_write ?? current.cache.write,
        },
      };
      prices.push(current);
    }
    return { ref: `${provider}/${model}`, name: model, provider, releaseDate: release_date, prices };
  });
}

export function formatPrice(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return "-";
  if (value === 0) return "$0";
  return `$${priceFormat.format(value)}`;
}

export function basePrice(model: PriceModel): ModelPrice | undefined {
  return model.prices?.find((price) => price.tier === undefined);
}

export function filterPrices(models: PriceModel[], query: string, provider: string, sort: PriceSort): PriceModel[] {
  return priceSearch(models, sort)(query, provider);
}

export function priceSearch(models: PriceModel[], sort: PriceSort) {
  const indexed = [...models].sort((a, b) => {
      if (sort === "release") {
        const order = (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "");
        if (order !== 0) return order;
      }
      if (sort === "input" || sort === "output") {
        const left = basePrice(a)?.[sort] ?? Number.POSITIVE_INFINITY;
        const right = basePrice(b)?.[sort] ?? Number.POSITIVE_INFINITY;
        if (left !== right) return left - right;
      }
      return a.name.localeCompare(b.name) || a.ref.localeCompare(b.ref);
    }).map((model) => ({ model, text: `${model.name}\n${model.ref}\n${model.provider}`.toLowerCase() }));
  return (query: string, provider: string): PriceModel[] => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return indexed.filter(({ model, text }) => (provider === "" || model.provider === provider) && terms.every((term) => text.includes(term)))
      .map(({ model }) => model);
  };
}
