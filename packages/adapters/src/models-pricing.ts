import { CatalogRatesSchema, UsageMessageSchema, catalogMessageCost, parseModelCatalog, type CatalogRate } from "./models-catalog.js";

const SOURCE = "https://models.dev/api.json";
const DAY = 86_400_000;
interface Snapshot {
  source: string;
  fetchedAt: number;
  payload: unknown;
}
interface CatalogStore {
  get(id: string): Snapshot | undefined;
  put(id: string, snapshot: Snapshot): void;
}
interface PricingOptions {
  request?: typeof fetch;
  now?: () => number;
  warn?: (message: string) => void;
}

export function createModelsPricing(store: CatalogStore, options: PricingOptions = {}) {
  const now = options.now ?? Date.now;
  const request = options.request ?? fetch;
  let inFlight: Promise<readonly CatalogRate[]> | undefined;
  let retryAt = 0;
  let loaded: { rates: CatalogRate[]; fetchedAt: number } | undefined;
  let read = false;
  function cached() {
    if (read) return loaded;
    read = true;
    const snapshot = store.get("models.dev");
    if (!snapshot || snapshot.source !== SOURCE) return;
    const parsed = CatalogRatesSchema.safeParse(snapshot.payload);
    loaded = parsed.success ? { rates: parsed.data, fetchedAt: snapshot.fetchedAt } : undefined;
    return loaded;
  }
  async function refresh(): Promise<readonly CatalogRate[]> {
    try {
      const response = await request(SOURCE, { signal: AbortSignal.timeout(15_000), redirect: "error" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > 32 * 1024 * 1024) throw new Error("catalog exceeds size limit");
      const rates = parseModelCatalog(JSON.parse(text));
      const fetchedAt = now();
      store.put("models.dev", { source: SOURCE, fetchedAt, payload: rates });
      loaded = { rates, fetchedAt };
      read = true;
      retryAt = 0;
      return rates;
    } catch (error) {
      retryAt = now() + 60_000;
      options.warn?.(
        `models.dev refresh failed; retaining last valid prices: ${error instanceof Error ? error.message : "invalid response"}`,
      );
      const previous = cached();
      if (previous) return previous.rates;
      throw new Error("Token cost unavailable: no valid models.dev catalog");
    }
  }
  async function loadRates() {
    const previous = cached();
    if (previous && (now() - previous.fetchedAt < DAY || now() < retryAt)) return previous.rates;
    if (now() < retryAt) throw new Error("Token cost unavailable: models.dev refresh retry deferred");
    if (inFlight) return inFlight;
    inFlight = refresh();
    try {
      return await inFlight;
    } finally {
      inFlight = undefined;
    }
  }
  return {
    async messageCost(value: unknown): Promise<number | undefined> {
      const parsed = UsageMessageSchema.safeParse(value);
      if (!parsed.success) return undefined;
      if (parsed.data.cost !== undefined && parsed.data.cost > 0) return parsed.data.cost;
      if (
        Object.values(parsed.data.tokens.cache).reduce(
          (a, b) => a + b,
          parsed.data.tokens.input + parsed.data.tokens.output + parsed.data.tokens.reasoning,
        ) === 0
      )
        return 0;
      return catalogMessageCost(value, await loadRates());
    },
  };
}
