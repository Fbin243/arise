import { expect, test } from "bun:test";
import { approvalAction } from "./approval.js";

test("approval handles approve, reject and revise messages", async () => {
  const ctx = {
    with: {},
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
    step: { id: "gate", stage: "gate", rules: { fail: false, revise: true, timeout: false } },
    input: undefined,
    entering: false,
    facts: { get: () => undefined, all: () => ({}) },
    steps: {},
    signal: new AbortController().signal,
    use: () => {
      throw new Error("unused");
    },
  };
  expect(await approvalAction.signal?.(ctx, { kind: "decide", choice: "approve" })).toMatchObject({
    handled: true,
    status: "success",
    outputs: { choice: "approve" },
  });
  expect(await approvalAction.signal?.(ctx, { kind: "decide", choice: "reject", note: "no" })).toMatchObject({
    handled: true,
    status: "fail",
    detail: "no",
  });
  expect(await approvalAction.signal?.(ctx, { kind: "message", text: "more" })).toMatchObject({ handled: true, status: "revise" });
});
