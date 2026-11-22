import { expect, test } from "bun:test";
import type { WatchSpec } from "./deps.js";

test("watch specs carry quest, step and watcher fields", () => {
  const spec: WatchSpec = { questId: "q", stepId: "w", every: "30s", watcher: "demo.look", with: { id: "1" } };
  expect(spec.watcher).toBe("demo.look");
  expect(spec.with).toEqual({ id: "1" });
});
