import { expect, test } from "bun:test";
import type { Capability, StepContext } from "@arise/sdk/plugin";
import type { CallState } from "../engine/calls.js";
import { callAction } from "./call.js";

function ctx(withValue: unknown, state: CallState, seen: unknown[] = []): StepContext {
  return {
    with: withValue,
    config: {},
    quest: {
      id: "q",
      repoId: null,
      repoPath: null,
      title: "",
      prompt: "",
      ref: null,
      workdir: null,
      pipeline: "p",
      sessionId: null,
      stage: "s",
      fixLoops: 0,
      needsHuman: false,
    },
    step: { id: "a", stage: "a", rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering: true,
    facts: { get: () => undefined, all: () => ({}) },
    steps: {},
    signal: new AbortController().signal,
    use: <I>(_cap: Capability<I>): I =>
      ({
        calls: {
          ensure: async (request: unknown) => {
            seen.push(request);
            return state;
          },
        },
      }) as I,
  };
}

test("declares the call options and requires only the kernel", () => {
  expect(callAction.id).toBe("pipeline.call");
  expect(callAction.requires.map((c) => c.id)).toEqual(["kernel"]);
  expect(callAction.options.parse({ pipeline: "p" })).toMatchObject({ prompt: "", facts: {}, labels: {} });
  expect(callAction.options.safeParse({ pipeline: "p", extra: 1 }).success).toBe(false);
});

test("waits while the child runs, fails when it stops and returns its outputs when it completes", async () => {
  const seen: unknown[] = [];
  const options = { pipeline: "child", prompt: "go", facts: { a: 1 }, labels: {}, result: "work" };
  expect(await callAction.run(ctx(options, { state: "running", questId: "abcdefghij" }, seen))).toEqual({
    kind: "wait",
    detail: "waiting for child quest abcdefgh",
  });
  expect(await callAction.run(ctx(options, { state: "failed", questId: "c", detail: "child quest c was stopped" }))).toEqual({
    kind: "fail",
    detail: "child quest c was stopped",
  });
  const done = await callAction.run(
    ctx(options, { state: "done", questId: "c1", steps: { work: { text: "hi" } }, result: { text: "hi" } }),
  );
  expect(done).toMatchObject({ kind: "success", outputs: { questId: "c1", steps: { work: { text: "hi" } }, result: { text: "hi" } } });
  expect(seen).toEqual([{ pipeline: "child", prompt: "go", facts: { a: 1 }, labels: {}, repo: undefined, result: "work" }]);
});
