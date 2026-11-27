import { z } from "zod";

const usage = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  reasoning: z.number().nonnegative(),
  cache: z.object({ read: z.number().nonnegative(), write: z.number().nonnegative() }),
});
const message = z.object({
  type: z.literal("assistant"),
  model: z.object({ providerID: z.string(), id: z.string() }),
  cost: z.number().nonnegative().optional(),
  tokens: usage,
});
const source = "https://developers.openai.com/api/docs/pricing";
const rates: Record<string, readonly [number, number, number, number, number, number]> = {
  "gpt-6.1-sol": [2, 10, 0.1, 4, 15, 0.2],
  "gpt-6.1-terra": [1, 5, 0.05, 2, 7.5, 0.1],
  "gpt-6-luna": [0.1, 0.5, 0.01, 0.2, 0.75, 0.02],
};

export function officialMessageCost(value: unknown): number | undefined {
  const parsed = message.safeParse(value);
  if (!parsed.success) return undefined;
  const item = parsed.data;
  if (item.cost !== undefined && item.cost > 0) return item.cost;
  if (item.model.providerID !== "openai") return undefined;
  const rate = rates[item.model.id.split("#")[0] ?? ""];
  if (rate === undefined || item.tokens.cache.write > 0) return undefined;
  const { input, output, reasoning, cache } = item.tokens;
  const long = input + cache.read > 272_000;
  const [shortInput, shortOutput, shortCache, longInput, longOutput, longCache] = rate;
  const inputRate = long ? longInput : shortInput;
  const outputRate = long ? longOutput : shortOutput;
  const cacheRate = long ? longCache : shortCache;
  return (input * inputRate + (output + reasoning) * outputRate + cache.read * cacheRate) / 1_000_000;
}

interface PricingHost {
  message: {
    list(input: { sessionID: string; order: "asc"; limit: number; cursor?: string }): Promise<{
      data: readonly unknown[];
      cursor: { next?: string | null };
    }>;
  };
}

function messageCost(value: unknown): number {
  const kind = z.object({ type: z.string() }).safeParse(value);
  if (!kind.success || kind.data.type !== "assistant") return 0;
  const cost = officialMessageCost(value);
  if (cost === undefined) throw new Error(`Token cost unavailable: unsupported usage or model; official Standard rates: ${source}`);
  return cost;
}

export async function officialSessionCost(host: PricingHost, sessionID: string): Promise<number> {
  let cursor: string | undefined;
  let total = 0;
  const seen = new Set<string>();
  for (let page = 0; page < 100; page++) {
    const result = await host.message.list({ sessionID, order: "asc", limit: 200, ...(cursor ? { cursor } : {}) });
    for (const item of result.data) total += messageCost(item);
    const next = result.cursor.next;
    if (!next) return total;
    if (seen.has(next)) throw new Error("Token cost pagination repeated");
    seen.add(next);
    cursor = next;
  }
  throw new Error("Token cost pagination limit reached");
}
