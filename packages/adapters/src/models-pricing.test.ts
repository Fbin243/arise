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
  const doc = { p: { models: { m: { cost: { input: 2, output: 10 } } } } };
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
