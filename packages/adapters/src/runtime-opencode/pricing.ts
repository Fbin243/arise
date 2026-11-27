import { z } from "zod";
import { UsageMessageSchema, nativeMessageCost } from "../models-catalog.js";

interface PricingHost {
  message: {
    list(input: { sessionID: string; order?: "asc"; limit: number; cursor?: string }): Promise<{
      data: readonly unknown[];
      cursor: { next?: string | null };
    }>;
  };
}

function unavailableCost(value: unknown): Error {
  const identity = z.object({ model: z.object({ providerID: z.string(), id: z.string() }) }).safeParse(value);
  const label = identity.success ? `${identity.data.model.providerID}/${identity.data.model.id}` : "unknown model";
  const parsed = UsageMessageSchema.safeParse(value);
  const reason = parsed.success
    ? "missing models.dev rates for the model or its token categories"
    : `unsupported usage (${[...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))].join(", ")})`;
  return new Error(`Token cost unavailable for ${label}: ${reason}`);
}

async function messageCost(value: unknown, price: PriceMessage): Promise<number> {
  const kind = z.object({ type: z.string(), tokens: z.unknown().optional() }).safeParse(value);
  if (!kind.success || kind.data.type !== "assistant") return 0;
  const native = nativeMessageCost(value);
  if (native !== undefined) return native;
  if (kind.data.tokens === undefined || kind.data.tokens === null) return 0;
  const cost = await price(value);
  if (cost === undefined) throw unavailableCost(value);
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
