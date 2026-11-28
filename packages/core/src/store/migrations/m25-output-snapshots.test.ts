import { expect, test } from "bun:test";
import { Store } from "../index.js";

test("new stores support complete output snapshots", () => {
  const store = new Store();
  try {
    store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
    store.outputs.setAll("q", "s", 1, { old: true });
    store.outputs.snapshot("q", "s", 2, { current: false });
    expect(store.outputs.all("q")).toEqual({ s: { current: false } });
  } finally {
    store.close();
  }
});
