import { expect, test } from "bun:test";
import { caps, defineAction, outcome, type StepContext, z } from "@arise/sdk/plugin";
import { ActionRegistry } from "../actions/registry.js";
import { invokeThen } from "./then-call.js";

test("invokes a registered action including custom ids", async () => {
  const custom = defineAction({
    id: "demo.echo",
    options: z.object({ text: z.string() }),
    outputs: z.object({ text: z.string() }),
    run: async (step) => outcome("success", step.with.text, { text: step.with.text }),
  });
  const actions = new ActionRegistry();
  actions.register(custom);
  const ctx = {
    with: { text: "hi" },
    config: {},
    quest: {
      id: "cron:job",
      repoId: "",
      repoPath: "",
      title: "",
      prompt: "",
      branch: null,
      worktree: null,
      pipeline: "",
      sessionId: null,
      stage: "",
      fixLoops: 0,
      needsHuman: false,
    },
    step: { id: "then", stage: "then", rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering: true,
    facts: { get: () => undefined, all: () => ({}) },
    steps: {},
    signal: new AbortController().signal,
    use: () => {
      throw new Error(caps.events.id);
    },
  } satisfies StepContext;
  expect(await invokeThen(actions, "demo.echo", { ...ctx, with: { text: "hi" } })).toEqual({
    kind: "success",
    detail: "hi",
    outputs: { text: "hi" },
  });
});
