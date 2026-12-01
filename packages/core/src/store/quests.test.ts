import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { openDb } from "./db.js";
import { Store } from "./index.js";
import { QuestsRepo } from "./quests.js";

const closes: (() => void)[] = [];

afterEach(() => {
  mock.restore();
  for (const close of closes.splice(0)) close();
});

function fixture(count = 0) {
  const db = openDb(":memory:");
  closes.push(() => db.close());
  const quests = new QuestsRepo(db);
  db.raw.transaction(() => {
    for (let i = 0; i < count; i++) {
      quests.insert({ id: `q-${String(i).padStart(5, "0")}`, repoId: null, title: `Item ${i}`, prompt: "private", pipeline: "p", at: i });
    }
  })();
  return { db, quests };
}

test("bounds primary-key pages and literal search windows across thousands of rows", () => {
  const { db, quests } = fixture(5000);
  const reads = spyOn(db, "all");
  const first = quests.page({ limit: 200 });
  expect(first).toMatchObject({ truncated: true, next: "q-00199" });
  expect(first.items).toHaveLength(200);
  expect(first.items[0]).not.toHaveProperty("prompt");
  const search = quests.page({ limit: 200, after: "q-00199", q: "ITEM 399" });
  expect(search.items.map((row) => row.id)).toEqual(["q-00399"]);
  expect(search.next).toBe("q-00399");
  expect(quests.page({ limit: 2, q: "%" })).toMatchObject({ items: [], next: "q-00001", truncated: true });
  expect(quests.page({ limit: 2, repo: "missing" })).toMatchObject({ items: [], next: "q-00001", truncated: true });
  expect(quests.page({ limit: 2, after: "q-04998" })).toMatchObject({ items: [{ id: "q-04999" }], truncated: false });
  expect(quests.page({ limit: 2, after: "z" })).toMatchObject({ items: [], truncated: false, examined: 0 });
  for (const [query] of reads.mock.calls) {
    const compiled = query.compile();
    expect(compiled.sql).toContain('where "id" > ? order by "id" asc limit ?');
    expect(compiled.parameters.at(-1)).toBeLessThanOrEqual(201);
    const bindings = compiled.parameters.map((value) => {
      if (typeof value === "string" || typeof value === "number") return value;
      throw new Error("unexpected binding");
    });
    const details = db.raw.query<{ detail: string }, (string | number)[]>(`EXPLAIN QUERY PLAN ${compiled.sql}`).all(...bindings);
    expect(details.map((row) => row.detail).join(" ")).toContain("SEARCH quests USING INDEX sqlite_autoindex_quests_1");
    expect(details.some((row) => /SCAN|TEMP B-TREE/.test(row.detail))).toBe(false);
  }
  expect(reads.mock.results.every((result) => Array.isArray(result.value) && result.value.length <= 201)).toBe(true);
});

test("cursor does not lose unchanged identities when timestamps and titles change", () => {
  const { quests } = fixture(7);
  const first = quests.page({ limit: 2 });
  quests.patch("q-00005", { title: "changed", updated_at: -100, completed: 1 });
  quests.patch("q-00000", { title: "changed first", updated_at: 999999 });
  const seen = first.items.map((row) => row.id);
  let next = first.next;
  while (next !== undefined) {
    const page = quests.page({ limit: 2, after: next });
    seen.push(...page.items.map((row) => row.id));
    next = page.next;
  }
  expect(seen).toEqual(Array.from({ length: 7 }, (_, i) => `q-0000${i}`));
  expect(quests.page({ limit: 2, after: "q-00004" }).items[0]).toMatchObject({ title: "changed", updated_at: -100 });
});

test("exact identities win and prefixes use bounded indexed ranges without wildcard expansion", () => {
  const { db, quests } = fixture(5000);
  for (const id of ["a", "abc", "abd", "a%", "a_", "🙂one", "🙂two", "\ud7ffx", "\ue000x", "\u{10ffff}x"]) {
    quests.insert({ id, repoId: null, title: "t", prompt: "p", pipeline: "p", at: 0 });
  }
  const reads = spyOn(db, "all");
  expect(quests.identities("a")).toEqual(["a"]);
  expect(quests.identities("ab")).toEqual(["abc", "abd"]);
  expect(quests.identities("a%")).toEqual(["a%"]);
  expect(quests.identities("a_")).toEqual(["a_"]);
  expect(quests.identities("q-04999")).toEqual(["q-04999"]);
  expect(quests.identities("q-")).toEqual(["q-00000", "q-00001"]);
  expect(quests.identities("🙂")).toEqual(["🙂one", "🙂two"]);
  expect(quests.identities("\ud7ff")).toEqual(["\ud7ffx"]);
  expect(quests.identities("🙂o")).toEqual(["🙂one"]);
  expect(quests.identities("\u{10ffff}")).toEqual(["\u{10ffff}x"]);
  expect(quests.identities("Q-")).toEqual([]);
  expect(quests.identities("unknown")).toEqual([]);
  for (const [query] of reads.mock.calls) {
    const compiled = query.compile();
    expect(compiled.sql).not.toContain("like");
    expect(compiled.sql).toContain('select "id"');
    expect(compiled.parameters.at(-1)).toBe(2);
    const bindings = compiled.parameters.map((value) => {
      if (typeof value === "string" || typeof value === "number") return value;
      throw new Error("unexpected binding");
    });
    const details = db.raw.query<{ detail: string }, (string | number)[]>(`EXPLAIN QUERY PLAN ${compiled.sql}`).all(...bindings);
    expect(details.map((row) => row.detail).join(" ")).toContain("SEARCH quests USING COVERING INDEX sqlite_autoindex_quests_1");
    expect(details.some((row) => /SCAN|TEMP B-TREE/.test(row.detail))).toBe(false);
  }
  expect(reads.mock.results.every((result) => Array.isArray(result.value) && result.value.length <= 2)).toBe(true);
});

test("rejects invalid storage bounds and supports empty stores", () => {
  const { quests } = fixture();
  for (const limit of [0, -1, 201, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => quests.page({ limit })).toThrow("invalid quest page limit");
  }
  expect(() => quests.identities("")).toThrow("empty quest prefix");
  expect(quests.page({ limit: 1 })).toEqual({ items: [], truncated: false, examined: 0, scanLimit: 2, searchMode: "candidate-window" });
  expect(quests.identities("x")).toEqual([]);
});

test("inserts quests without a repo or working directory and patches them", () => {
  const store = new Store();
  closes.push(() => store.close());
  store.quests.insert({ id: "q1", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 5 });
  expect(store.quests.must("q1")).toMatchObject({ repo_id: null, ref: null, workdir: null, published: 0, stage: "queued", created_at: 5 });
  store.quests.patch("q1", { workdir: "/w", ref: "r", published: 1, updated_at: 9 });
  expect(store.quests.must("q1")).toMatchObject({ workdir: "/w", ref: "r", published: 1, updated_at: 9 });
});

test("lists quests newest first, in insertion order for ids, and fails on unknown ids", () => {
  const store = new Store();
  closes.push(() => store.close());
  store.quests.insert({ id: "old", repoId: null, title: "o", prompt: "p", pipeline: "p", at: 1 });
  store.quests.insert({ id: "new", repoId: null, title: "n", prompt: "p", pipeline: "p", at: 2 });
  expect(store.quests.all().map((q) => q.id)).toEqual(["new", "old"]);
  expect(store.quests.ids()).toEqual(["old", "new"]);
  expect(store.quests.get("missing")).toBeUndefined();
  expect(() => store.quests.must("missing")).toThrow("quest not found");
});
