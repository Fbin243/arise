import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("adds a repository once per path and looks it up", () => {
  const store = new Store();
  const id = store.repos.add("/a", "a");
  expect(store.repos.add("/a", "renamed")).toBe(id);
  store.repos.add("/b", "b");
  expect(store.repos.get(id)).toEqual({ id, path: "/a", name: "a" });
  expect(store.repos.all().map((r) => r.name)).toEqual(["a", "b"]);
  expect(store.repos.get("missing")).toBeUndefined();
});

test("must fails for a missing repo and for a quest without one", () => {
  const store = new Store();
  expect(() => store.repos.must(null)).toThrow("quest has no repository");
  expect(() => store.repos.must("missing")).toThrow("repo not found");
  const id = store.repos.add("/a", "a");
  expect(store.repos.must(id).path).toBe("/a");
});
