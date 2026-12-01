import { afterEach, expect, test } from "bun:test";
import { Store } from "@arise/core";
import { Hono } from "hono";
import { questPageRoutes } from "./routes-quest-pages.js";

const stores: Store[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function fixture() {
  const store = new Store();
  stores.push(store);
  for (const id of ["a", "abc", "abd", "b"]) {
    store.quests.insert({ id, repoId: null, title: `Title ${id}`, prompt: "private", pipeline: "p", at: 0 });
  }
  return { store, app: new Hono().route("/api", questPageRoutes({ store })) };
}

test("serves explicit bounded summary pages, filters and final-page markers", async () => {
  const { app } = fixture();
  const response = await app.request("/api/quest-summaries?limit=2");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ items: [{ id: "a" }, { id: "abc" }], next: "abc", truncated: true });
  expect(await (await app.request("/api/quest-summaries?limit=2&after=abc")).json()).toMatchObject({
    items: [{ id: "abd" }, { id: "b" }],
    truncated: false,
  });
  expect(await (await app.request("/api/quest-summaries?limit=1&q=missing")).json()).toEqual({
    items: [],
    next: "a",
    truncated: true,
    examined: 2,
    scanLimit: 2,
    searchMode: "candidate-window",
  });
  expect(await (await app.request("/api/quest-summaries?q=TITLE%20ABD")).json()).toMatchObject({
    items: [{ id: "abd" }],
    truncated: false,
  });
  expect(await (await app.request("/api/quest-summaries?repo=unknown")).json()).toEqual({
    items: [],
    truncated: false,
    examined: 4,
    scanLimit: 101,
    searchMode: "candidate-window",
  });
  expect((await app.request("/api/quests")).status).toBe(404);
});

test("validates all page bounds before store access", async () => {
  const { app } = fixture();
  for (const query of ["limit=0", "limit=201", "limit=1.5", "limit=nope", "limit=", "after=", "repo=", `q=${"x".repeat(257)}`]) {
    expect((await app.request(`/api/quest-summaries?${query}`)).status).toBe(400);
  }
});

test("resolves full identity, unique literal prefixes and bounded structured ambiguity", async () => {
  const { app, store } = fixture();
  store.quests.insert({ id: "literal%one", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 0 });
  expect(await (await app.request("/api/quest-identities/a")).json()).toEqual({ id: "a" });
  expect(await (await app.request("/api/quest-identities/abc")).json()).toEqual({ id: "abc" });
  expect(await (await app.request("/api/quest-identities/literal%25")).json()).toEqual({ id: "literal%one" });
  const ambiguous = await app.request("/api/quest-identities/ab");
  expect(ambiguous.status).toBe(409);
  expect(await ambiguous.json()).toEqual({
    error: "ambiguous quest prefix",
    code: "QUEST_AMBIGUOUS",
    matches: ["abc", "abd"],
    truncated: true,
  });
  const absent = await app.request("/api/quest-identities/missing");
  expect(absent.status).toBe(404);
  expect(await absent.json()).toEqual({ error: "quest not found", code: "QUEST_NOT_FOUND" });
  expect((await app.request(`/api/quest-identities/${"x".repeat(513)}`)).status).toBe(400);
});
