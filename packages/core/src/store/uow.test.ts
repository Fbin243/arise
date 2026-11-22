import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("commits a transaction and rolls it back on error", () => {
  const store = new Store();
  const repo = store.repos.add("/r", "r");
  expect(store.withTx(() => store.repos.must(repo).name)).toBe("r");
  expect(() =>
    store.withTx(() => {
      store.repos.add("/other", "other");
      throw new Error("boom");
    }),
  ).toThrow("boom");
  expect(store.repos.all().map((r) => r.name)).toEqual(["r"]);
});
