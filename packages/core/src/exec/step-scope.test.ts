import { expect, test } from "bun:test";
import { StepSchema } from "../registry/schemas/pipeline.js";
import { StepRuns } from "./step-runs.js";
import type { StepScope } from "./step-scope.js";

test("step scope carries run metadata", () => {
  const step = StepSchema.parse({ id: "a", uses: "channel.send" });
  const run = new StepRuns().begin("q", "a");
  const scope: StepScope = { d: {} as StepScope["d"], questId: "q", step, input: undefined, entering: true, run, source: "quest:q" };
  expect(scope.entering).toBe(true);
  expect(scope.source).toBe("quest:q");
});
