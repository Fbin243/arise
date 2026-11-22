import { expect, test } from "bun:test";
import { StepCancelled, StepRuns } from "./step-runs.js";

test("tracks, cancels and releases step runs", () => {
  const runs = new StepRuns();
  const run = runs.begin("q", "build");
  expect(runs.of("q", "build")).toBe(run);
  runs.cancel(run);
  expect(run.cancelled).toBe(true);
  expect(run.ctl.signal.aborted).toBe(true);
  runs.release("q", run);
  expect(runs.of("q", "build")).not.toBe(run);
  expect(new StepCancelled("build").message).toContain("build");
});
