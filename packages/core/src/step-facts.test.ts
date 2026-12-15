import { expect, test } from "bun:test";
import { stepFactsOf } from "./step-facts.js";

test("derives approval, completion and waiting facts from step rows", () => {
  const defs = [
    { id: "a", uses: "approval" },
    { id: "b", uses: "wait" },
  ];
  expect(stepFactsOf(defs, [{ step_id: "a", status: "wait" }])).toEqual({
    approvalWait: true,
    haltedStep: false,
    runningStep: false,
    stepsComplete: false,
    waiting: false,
  });
  expect(stepFactsOf(defs, [{ step_id: "b", status: "wait" }])).toEqual({
    approvalWait: false,
    haltedStep: false,
    runningStep: false,
    stepsComplete: false,
    waiting: true,
  });
  expect(
    stepFactsOf(defs, [
      { step_id: "a", status: "success" },
      { step_id: "b", status: "success" },
    ]).stepsComplete,
  ).toBe(true);
  expect(stepFactsOf([], []).stepsComplete).toBe(false);
});

test("a persisted running step counts even when its definition is absent", () => {
  const defs = [{ id: "task", uses: "script" }];
  expect(stepFactsOf(defs, [{ step_id: "task", status: "running" }]).runningStep).toBe(true);
  expect(stepFactsOf([], [{ step_id: "task", status: "running" }]).runningStep).toBe(true);
  expect(stepFactsOf(defs, [{ step_id: "task", status: "pending" }]).runningStep).toBe(false);
  expect(stepFactsOf([], []).runningStep).toBe(false);
});

test("a persisted halt counts even when its definition is absent", () => {
  expect(stepFactsOf([], [{ step_id: "task", status: "halted" }]).haltedStep).toBe(true);
});
