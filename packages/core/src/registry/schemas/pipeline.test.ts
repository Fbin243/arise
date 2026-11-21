import { expect, test } from "bun:test";
import { PipelineDocSchema, lowerPipeline } from "./pipeline.js";

test("pipelines require steps with uses and reject unknown keys", () => {
  const doc = PipelineDocSchema.parse({ steps: [{ id: "s", uses: "script", with: { run: "a.sh" }, when: "labels.env == 'prod'" }] });
  expect(lowerPipeline(doc, "p").steps[0]?.uses).toBe("script");
  expect(PipelineDocSchema.safeParse({ steps: [{ id: "s", uses: "script", kind: "shell" }] }).success).toBe(false);
});
