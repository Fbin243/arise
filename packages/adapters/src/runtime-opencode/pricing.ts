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
function nativeMessageCost(value: unknown): number | undefined {
  const parsed = message.safeParse(value);
  if (!parsed.success) return undefined;
  const item = parsed.data;
  if (item.cost !== undefined && item.cost > 0) return item.cost;
  const { input, output, reasoning, cache } = item.tokens;
  return input + output + reasoning + cache.read + cache.write === 0 ? 0 : undefined;
}

interface PricingHost {
  message: {
    list(input: { sessionID: string; order?: "asc"; limit: number; cursor?: string }): Promise<{
      data: readonly unknown[];
      cursor: { next?: string | null };
    }>;
  };
}

async function messageCost(value: unknown, price: PriceMessage): Promise<number> {
  const kind = z.object({ type: z.string() }).safeParse(value);
  if (!kind.success || kind.data.type !== "assistant") return 0;
  const cost = nativeMessageCost(value) ?? (await price(value));
  if (cost === undefined) throw new Error("Token cost unavailable: unsupported usage or missing models.dev model rates");
  return cost;
}

export type PriceMessage = (value: unknown) => Promise<number | undefined>;

export async function sessionCost(host: PricingHost, sessionID: string, price: PriceMessage): Promise<number> {
  let cursor: string | undefined;
  let total = 0;
  const seen = new Set<string>();
  for (let page = 0; page < 100; page++) {
    const result = await host.message.list({ sessionID, limit: 200, ...(cursor ? { cursor } : { order: "asc" as const }) });
    for (const item of result.data) total += await messageCost(item, price);
    const next = result.cursor.next;
    if (!next) return total;
    if (seen.has(next)) throw new Error("Token cost pagination repeated");
    seen.add(next);
    cursor = next;
  }
  throw new Error("Token cost pagination limit reached");
}
