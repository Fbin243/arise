import { z } from "zod";

const amount = z.number().finite().nonnegative();
const base = z.object({ input: amount, output: amount, cache_read: amount.optional(), cache_write: amount.optional() });
const tier = base.partial().extend({ tier: z.object({ type: z.literal("context"), size: amount }) });
export const ModelRateSchema = base.extend({ tiers: z.array(tier).default([]) });
const releaseDate = z.iso.date().optional().catch(undefined);
export const CatalogRateSchema = z.object({ provider: z.string(), model: z.string(), release_date: releaseDate, cost: ModelRateSchema });
export const CatalogRatesSchema = z.array(CatalogRateSchema).min(1);
export type CatalogRate = z.infer<typeof CatalogRateSchema>;
const document = z.record(
  z.string(),
  z.object({ models: z.record(z.string(), z.object({ release_date: releaseDate, cost: z.unknown().optional() })) }),
);

export function parseModelCatalog(value: unknown): CatalogRate[] {
  const providers = document.parse(value);
  const rates: CatalogRate[] = [];
  for (const [provider, item] of Object.entries(providers)) {
    for (const [model, entry] of Object.entries(item.models)) {
      if (entry.cost === undefined) continue;
      rates.push({ provider, model, release_date: entry.release_date, cost: ModelRateSchema.parse(entry.cost) });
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

const reportedCost = z.object({ type: z.literal("assistant"), cost: amount.positive() });

export function nativeMessageCost(value: unknown): number | undefined {
  const reported = reportedCost.safeParse(value);
  if (reported.success) return reported.data.cost;
  const parsed = UsageMessageSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { input, output, reasoning, cache } = parsed.data.tokens;
  return input + output + reasoning + cache.read + cache.write === 0 ? 0 : undefined;
}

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
  const native = nativeMessageCost(value);
  if (native !== undefined) return native;
  return catalogMessageBreakdown(value, rates)?.total;
}

const CLAUDE_ALIASES = new Set(["sonnet", "opus", "haiku", "fable"]);

function latestAliasRow(rates: readonly CatalogRate[], alias: string): CatalogRate | undefined {
  const family = new RegExp(`^claude-${alias}-\\d+(?:-\\d+)?$`);
  let latest: CatalogRate | undefined;
  for (const rate of rates) {
    if (rate.provider !== "anthropic" || !family.test(rate.model)) continue;
    const newer = latest === undefined || (rate.release_date ?? "") > (latest.release_date ?? "");
    if (newer) latest = rate;
  }
  return latest;
}

function claudeRow(rates: readonly CatalogRate[], model: string): CatalogRate | undefined {
  const exact = rates.find((r) => r.provider === "anthropic" && r.model === model);
  if (exact) return exact;
  const unsized = model.replace(/\[[^\]]*\]$/, "");
  const sized = rates.find((r) => r.provider === "anthropic" && r.model === unsized);
  if (sized) return sized;
  return CLAUDE_ALIASES.has(unsized) ? latestAliasRow(rates, unsized) : undefined;
}

export function catalogMessageBreakdown(value: unknown, rates: readonly CatalogRate[]) {
  const parsed = UsageMessageSchema.safeParse(value);
  if (!parsed.success) return;
  const item = parsed.data;
  const { input, output, reasoning, cache } = item.tokens;
  const model = item.model.id.split("#")[0] ?? item.model.id;
  const provider = item.model.providerID;
  const row =
    rates.find((r) => r.provider === provider && r.model === model) ?? (provider === "claude-agent" ? claudeRow(rates, model) : undefined);
  if (!row) return;
  const rate = contextRate(row.cost, input + cache.read + cache.write);
  if (cache.read > 0 && rate.cache_read === undefined) return;
  if (cache.write > 0 && rate.cache_write === undefined) return;
  const parts = {
    input: (input * rate.input) / 1_000_000,
    output: (output * rate.output) / 1_000_000,
    reasoning: (reasoning * rate.output) / 1_000_000,
    cacheRead: (cache.read * (rate.cache_read ?? 0)) / 1_000_000,
    cacheWrite: (cache.write * (rate.cache_write ?? 0)) / 1_000_000,
  };
  return { ...parts, total: parts.input + parts.output + parts.reasoning + parts.cacheRead + parts.cacheWrite };
}
