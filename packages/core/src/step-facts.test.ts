import { expect, test } from "bun:test";
import { stepFactsOf } from "./step-facts.js";

test("derives approval, completion and waiting facts from step rows", () => {
  const defs = [
    { id: "a", uses: "approval" },
    { id: "b", uses: "wait" },
  ];
  expect(stepFactsOf(defs, [{ step_id: "a", status: "wait" }])).toEqual({ approvalWait: true, stepsComplete: false, waiting: false });
  expect(stepFactsOf(defs, [{ step_id: "b", status: "wait" }])).toEqual({ approvalWait: false, stepsComplete: false, waiting: true });
  expect(
    stepFactsOf(defs, [
      { step_id: "a", status: "success" },
      { step_id: "b", status: "success" },
    ]).stepsComplete,
  ).toBe(true);
  expect(stepFactsOf([], []).stepsComplete).toBe(false);
});
