import { expect, test } from "bun:test";
import { z } from "zod";
import { defineAction, outcome } from "./action.js";

test("defineAction parses options and outputs", async () => {
  const action = defineAction({
    id: "demo.echo",
    options: z.object({ text: z.string() }),
    outputs: z.object({ text: z.string() }),
    parallelSafe: true,
    run: async (ctx) => outcome("success", ctx.with.text, { text: ctx.with.text }),
  });
  const result = await action.run({
    with: { text: "hi" },
    config: {},
    quest: {
      id: "q",
      repoId: "",
      repoPath: "",
      title: "",
      prompt: "",
      branch: null,
      worktree: null,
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
    use: () => {
      throw new Error("unused");
    },
  });
  expect(result).toEqual({ kind: "success", detail: "hi", outputs: { text: "hi" } });
  expect(action.parallelSafe({ text: "hi" }, { agent: () => undefined })).toBe(true);
});
