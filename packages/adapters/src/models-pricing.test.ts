import { expect, test } from "bun:test";
import { createModelsPricing } from "./models-pricing.js";

function fixture() {
  let snapshot: { source: string; fetchedAt: number; payload: unknown } | undefined;
  const store = {
    get: () => snapshot,
    put: (_id: string, value: NonNullable<typeof snapshot>) => {
      snapshot = value;
    },
  };
  let now = 1000;
  let calls = 0;
  let failed = false;
  const doc = { p: { models: { m: { release_date: "2026-11-20", cost: { input: 2, output: 10 } } } } };
  const request: typeof fetch = Object.assign(
    async () => {
      calls++;
      return Response.json(failed ? {} : doc);
    },
    { preconnect: fetch.preconnect },
  );
  const pricing = createModelsPricing(store, { request, now: () => now });
  return {
    store,
    pricing,
    calls: () => calls,
    stale: () => {
      now += 86_400_001;
      failed = true;
    },
  };
}
const item = {
  type: "assistant",
  model: { providerID: "p", id: "m" },
  cost: 0,
  tokens: { input: 1000, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
};

test("shares one refresh, persists validated prices and reuses fresh database snapshots", async () => {
  const f = fixture();
  expect(await Promise.all([f.pricing.messageCost(item), f.pricing.messageCost(item)])).toEqual([0.003, 0.003]);
  expect(f.calls()).toBe(1);
  expect(f.store.get()).toMatchObject({ source: "https://models.dev/api.json", fetchedAt: 1000 });
  expect(f.store.get()?.payload).toMatchObject([{ provider: "p", model: "m", release_date: "2026-11-20" }]);
  expect(await createModelsPricing(f.store, { now: () => 1001 }).messageCost(item)).toBe(0.003);
});

test("keeps the last good snapshot when refresh fails and backs off", async () => {
  const f = fixture();
  await f.pricing.messageCost(item);
  const previous = f.store.get();
  f.stale();
  expect(await f.pricing.messageCost(item)).toBe(0.003);
  expect(f.store.get()).toEqual(previous);
  expect(await f.pricing.messageCost(item)).toBe(0.003);
  expect(f.calls()).toBe(2);
});

test("fails explicitly without valid prices and avoids requests for native costs", async () => {
  const f = fixture();
  expect(await f.pricing.messageCost({ ...item, cost: 1 })).toBe(1);
  expect(f.calls()).toBe(0);
  f.stale();
  await expect(f.pricing.messageCost(item)).rejects.toThrow("no valid");
  await expect(f.pricing.messageCost(item)).rejects.toThrow("deferred");
  expect(f.calls()).toBe(1);
});

test("prices native Claude usage from a persisted catalog without fetching or modifying it", async () => {
  const payload = [{ provider: "anthropic", model: "claude-opus-4-6", cost: { input: 5, output: 25, cache_read: 0.5, tiers: [] } }];
  const snapshot = { source: "https://models.dev/api.json", fetchedAt: 1000, payload };
  let reads = 0;
  const pricing = createModelsPricing(
    {
      get: () => {
        reads++;
        return snapshot;
      },
      put: () => {
        throw new Error("fresh catalog must not be rewritten");
      },
    },
    {
      now: () => 1001,
      request: Object.assign(
        async () => {
          throw new Error("fresh catalog must not be fetched");
        },
        { preconnect: fetch.preconnect },
      ),
    },
  );
  const native = {
    ...item,
    model: { providerID: "claude-agent", id: "claude-opus-4-6" },
    tokens: { ...item.tokens, cache: { read: 2000, write: 0 } },
  };
  expect(await pricing.messageCost(native)).toBeCloseTo(0.0085);
  expect(await pricing.messageCost(native)).toBeCloseTo(0.0085);
  expect(reads).toBe(1);
});

test("uses reported native costs even when token usage is absent", async () => {
  const f = fixture();
  expect(await f.pricing.messageCost({ type: "assistant", cost: 0.7 })).toBe(0.7);
  expect(f.calls()).toBe(0);
});
