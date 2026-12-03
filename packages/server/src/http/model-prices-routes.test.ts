import { expect, test } from "bun:test";
import { setup } from "../app/test-support.js";

const source = "https://models.dev/api.json";
const rates = [
  {
    provider: "anthropic",
    model: "claude-fixture",
    release_date: "2026-11-20",
    cost: {
      input: 3,
      output: 15,
      cache_read: 0.3,
      tiers: [{ tier: { type: "context", size: 200_000 }, input: 6 }],
    },
  },
  { provider: "disabled-provider", model: "not-in-runtime", cost: { input: 0, output: 2 } },
];

test("returns every saved models.dev rate independently of available runtime models", async () => {
  const { app, engine } = setup();
  engine.store.catalogs.put("models.dev", { source, fetchedAt: 1234, payload: rates });
  const response = await app.request("/api/model-prices");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    source,
    fetchedAt: 1234,
    rates: [rates[0], { ...rates[1], cost: { ...rates[1]?.cost, tiers: [] } }],
  });
  expect(engine.store.catalogs.get("models.dev")?.payload).toEqual(rates);
  const runtime = await app.request("/api/models");
  expect(runtime.status).toBe(200);
  expect(await runtime.json()).toEqual({
    available: [{ ref: "anthropic/claude-haiku-5-5", provider: "anthropic", name: "Haiku" }],
    errors: [],
  });
});

test("saved model prices use the same API authentication as the other daemon routes", async () => {
  const { rawApp } = setup();
  const response = await rawApp.request("/api/model-prices");
  expect(response.status).toBe(401);
});

test("an absent snapshot returns an empty saved catalog without populating the database", async () => {
  const { app, engine } = setup();
  const response = await app.request("/api/model-prices");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ source, fetchedAt: null, rates: [] });
  expect(engine.store.catalogs.get("models.dev")).toBeUndefined();
});

test("invalid saved prices fail explicitly instead of falling back to runtime prices", async () => {
  const { app, engine } = setup();
  for (const snapshot of [
    { source, fetchedAt: 1, payload: [{ provider: "p", model: "m", cost: { input: -1, output: 1 } }] },
    { source: "https://unexpected.test", fetchedAt: 1, payload: rates },
  ]) {
    engine.store.catalogs.put("models.dev", snapshot);
    const response = await app.request("/api/model-prices");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Saved models.dev catalog is invalid" });
  }
});
