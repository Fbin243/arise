import { expect, test } from "bun:test";
import { PipelineDocSchema, lowerPipeline } from "./pipeline.js";

test("pipelines require steps with uses and reject unknown keys", () => {
  const doc = PipelineDocSchema.parse({ steps: [{ id: "s", uses: "script", with: { run: "a.sh" }, when: "labels.env == 'prod'" }] });
  expect(lowerPipeline(doc, "p").steps[0]?.uses).toBe("script");
  expect(PipelineDocSchema.safeParse({ steps: [{ id: "s", uses: "script", kind: "shell" }] }).success).toBe(false);
});

test("v2 steps reject the removed with.onlyOnLoop and onlyOnLoop keys", () => {
  const step = { id: "s", uses: "script", with: { run: "a.sh" } };
  expect(PipelineDocSchema.safeParse({ steps: [{ ...step, onlyOnLoop: true }] }).success).toBe(false);
  expect(PipelineDocSchema.safeParse({ steps: [{ ...step, when: "input.given == true" }] }).success).toBe(true);
});

test("map takes a dotted path, a bounded parallelism and an item name", () => {
  const parse = (map: unknown) => PipelineDocSchema.safeParse({ steps: [{ id: "s", uses: "script", map }] });
  const doc = PipelineDocSchema.parse({ steps: [{ id: "s", uses: "script", map: { over: "steps.a.outputs.items" } }] });
  expect(lowerPipeline(doc, "p").steps[0]?.map).toEqual({ over: "steps.a.outputs.items", maxParallel: 4, as: "item" });
  expect(parse({ over: "steps.a.outputs.items", maxParallel: 0 }).success).toBe(false);
  expect(parse({ over: "steps.a.outputs.items", maxParallel: 65 }).success).toBe(false);
  expect(parse({ over: "{{ facts.list }}" }).success).toBe(false);
  expect(parse({ over: "facts.list", as: "bad name" }).success).toBe(false);
  expect(parse({ over: "facts.list", extra: 1 }).success).toBe(false);
});

test("on.cancel lists compensation steps with only id, uses, with and timeout", () => {
  const doc = PipelineDocSchema.parse({
    steps: [{ id: "s", uses: "script" }],
    on: { cancel: [{ id: "undo", uses: "script", with: { run: "undo.sh" }, timeout: "2m" }] },
  });
  expect(lowerPipeline(doc, "p").onCancel).toEqual([
    { id: "undo", uses: "script", with: { run: "undo.sh" }, needs: [], resume: false, timeoutMin: 2, on: {} },
  ]);
  expect(lowerPipeline(PipelineDocSchema.parse({ steps: [{ id: "s", uses: "script" }] }), "p").onCancel).toEqual([]);
  expect(
    PipelineDocSchema.safeParse({ steps: [{ id: "s", uses: "script" }], on: { cancel: [{ id: "u", uses: "script", needs: ["s"] }] } })
      .success,
  ).toBe(false);
});
