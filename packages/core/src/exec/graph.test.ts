import { expect, test } from "bun:test";
import { PipelineSchema } from "../registry/schemas/pipeline.js";
import { ancestorsOf, dependentsOf } from "./graph.js";

const def = PipelineSchema.parse({
  id: "p",
  steps: [
    { id: "a", uses: "script" },
    { id: "b", uses: "script", needs: ["a"] },
    { id: "c", uses: "script", needs: ["b"] },
    { id: "d", uses: "script", needs: ["a"] },
  ],
});

test("finds a step with everything that depends on it", () => {
  expect(dependentsOf(def, "b").sort()).toEqual(["b", "c"]);
  expect(dependentsOf(def, "a").sort()).toEqual(["a", "b", "c", "d"]);
  expect(dependentsOf(def, "c")).toEqual(["c"]);
});

test("finds every step a step needs, directly or not", () => {
  expect(ancestorsOf(def, "c").sort()).toEqual(["a", "b"]);
  expect(ancestorsOf(def, "a")).toEqual([]);
  expect(ancestorsOf(def, "missing")).toEqual([]);
});
