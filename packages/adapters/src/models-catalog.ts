import { z } from "zod";

const amount = z.number().finite().nonnegative();
const base = z.object({ input: amount, output: amount, cache_read: amount.optional(), cache_write: amount.optional() });
const tier = base.partial().extend({ tier: z.object({ type: z.literal("context"), size: amount }) });
export const ModelRateSchema = base.extend({ tiers: z.array(tier).default([]) });
export const CatalogRateSchema = z.object({ provider: z.string(), model: z.string(), cost: ModelRateSchema });
export const CatalogRatesSchema = z.array(CatalogRateSchema).min(1);
export type CatalogRate = z.infer<typeof CatalogRateSchema>;
const document = z.record(z.string(), z.object({ models: z.record(z.string(), z.object({ cost: z.unknown().optional() })) }));

export function parseModelCatalog(value: unknown): CatalogRate[] {
  const providers = document.parse(value);
  const rates: CatalogRate[] = [];
  for (const [provider, item] of Object.entries(providers)) {
    for (const [model, entry] of Object.entries(item.models)) {
      if (entry.cost === undefined) continue;
      rates.push({ provider, model, cost: ModelRateSchema.parse(entry.cost) });
    }
  }
  return CatalogRatesSchema.parse(rates);
}

export const UsageMessageSchema = z.object({
  type: z.literal("assistant"),
  model: z.object({ providerID: z.string(), id: z.string() }),
  cost: amount.optional(),
  tokens: z.object({
    input: amount,
    output: amount,
    reasoning: amount,
    cache: z.object({ read: amount, write: amount }),
  }),
});

function contextRate(cost: CatalogRate["cost"], context: number) {
  const applicable = cost.tiers.filter((t) => context > t.tier.size).sort((a, b) => a.tier.size - b.tier.size);
  let rate = { ...cost };
  for (const adjustment of applicable) {
    rate = {
      ...rate,
      input: adjustment.input ?? rate.input,
      output: adjustment.output ?? rate.output,
      cache_read: adjustment.cache_read ?? rate.cache_read,
      cache_write: adjustment.cache_write ?? rate.cache_write,
    };
  }
  return rate;
}

export function catalogMessageCost(value: unknown, rates: readonly CatalogRate[]): number | undefined {
  const parsed = UsageMessageSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const item = parsed.data;
  if (item.cost !== undefined && item.cost > 0) return item.cost;
  const { input, output, reasoning, cache } = item.tokens;
  if (input + output + reasoning + cache.read + cache.write === 0) return 0;
  const model = item.model.id.split("#")[0];
  const row = rates.find((r) => r.provider === item.model.providerID && r.model === model);
  if (!row) return undefined;
  const rate = contextRate(row.cost, input + cache.read + cache.write);
  if (cache.read > 0 && rate.cache_read === undefined) return undefined;
  if (cache.write > 0 && rate.cache_write === undefined) return undefined;
  return (
    (input * rate.input +
      (output + reasoning) * rate.output +
      cache.read * (rate.cache_read ?? 0) +
      cache.write * (rate.cache_write ?? 0)) /
    1_000_000
  );
}
