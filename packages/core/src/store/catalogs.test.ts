import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("atomically replaces catalog snapshots with source and fetch time", () => {
  const store = new Store();
  try {
    expect(store.catalogs.get("rates")).toBeUndefined();
    store.catalogs.put("rates", { source: "https://example.test", fetchedAt: 1, payload: { rate: 2 } });
    expect(store.catalogs.get("rates")).toEqual({ source: "https://example.test", fetchedAt: 1, payload: { rate: 2 } });
    store.catalogs.put("rates", { source: "https://example.test", fetchedAt: 2, payload: [3] });
    expect(store.catalogs.get("rates")?.payload).toEqual([3]);
    expect(store.catalogs.get("rates")?.fetchedAt).toBe(2);
  } finally {
    store.close();
  }
});
