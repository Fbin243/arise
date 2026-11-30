import { expect, test } from "bun:test";
import type { StepContext } from "@arise/sdk/plugin";
import { cwdOf, stepEnvelope } from "./envelope.js";

function ctx(over: Partial<StepContext> = {}): StepContext {
  return {
    with: { run: "a.py", n: 2 },
    config: {},
    quest: {
      id: "q",
      repoId: null,
      repoPath: null,
      title: "t",
      prompt: "p",
      ref: "r",
      workdir: null,
      pipeline: "pl",
      sessionId: "s",
      stage: "st",
      fixLoops: 3,
      needsHuman: true,
    },
    step: { id: "a", stage: "a", rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering: true,
    facts: { get: (key) => (key === "plan.text" ? "do it" : undefined), all: () => ({ k: 1 }) },
    steps: { prev: { n: 1 } },
    signal: new AbortController().signal,
    use: () => {
      throw new Error("unused");
    },
    ...over,
  };
}

test("builds the shared v2 envelope with selected quest fields", () => {
  const envelope = stepEnvelope(ctx(), { extra: "x" });
  expect(envelope).toEqual({
    quest: { extra: "x", id: "q", title: "t", prompt: "p", ref: "r", plan: "do it" },
    step: { id: "a" },
    dir: process.cwd(),
    entering: true,
    input: null,
    facts: { k: 1 },
    steps: { prev: { n: 1 } },
    params: { run: "a.py", n: 2 },
  });
});

test("carries the step input, and a null plan when none is set", () => {
  const envelope = stepEnvelope(ctx({ input: { prompt: "again" }, entering: false, facts: { get: () => undefined, all: () => ({}) } }), {});
  expect(envelope["input"]).toEqual({ prompt: "again" });
  expect(envelope["entering"]).toBe(false);
  expect(envelope["quest"]).toMatchObject({ plan: null });
});

test("cwdOf prefers the workdir, then the repo path", () => {
  const base = ctx().quest;
  expect(cwdOf({ quest: { ...base, workdir: "/w", repoPath: "/r" } })).toBe("/w");
  expect(cwdOf({ quest: { ...base, repoPath: "/r" } })).toBe("/r");
});
