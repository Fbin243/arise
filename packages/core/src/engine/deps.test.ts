import { expect, test } from "bun:test";
import type { PollSpec } from "./deps.js";

test("poll specs carry quest, step and probe fields", () => {
  const spec: PollSpec = { questId: "q", stepId: "w", every: "30s", probe: "demo.look", with: { id: "1" } };
  expect(spec.probe).toBe("demo.look");
  expect(spec.with).toEqual({ id: "1" });
});
