import { expect, test } from "bun:test";
import { type Capability, type RepoCap, type StepContext, caps } from "@arise/sdk";
import { repoCommitAction, repoDiffAction, repoPushAction, repoRebaseAction } from "./actions.js";

function ctxOf(repo: Partial<RepoCap>, options: Record<string, unknown> = {}): StepContext {
  const cap: RepoCap = {
    available: () => true,
    dir: () => "/wt",
    path: () => "/repo",
    base: () => "main",
    save: async () => true,
    diff: async () => "",
    update: async () => true,
    publish: async () => true,
    headSha: async () => "sha",
    ahead: async () => 0,
    ...repo,
  };
  return {
    with: options,
    config: {},
    quest: {
      id: "q",
      repoId: null,
      repoPath: null,
      title: "t",
      prompt: "p",
      ref: null,
      workdir: null,
      pipeline: "p",
      sessionId: null,
      stage: "s",
      fixLoops: 0,
      needsHuman: false,
    },
    step: { id: "save", stage: "save", rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering: true,
    facts: { get: () => undefined, all: () => ({}) },
    steps: {},
    signal: new AbortController().signal,
    use: <I>(c: Capability<I>): I => {
      if (c.id !== caps.repo.id) throw new Error(c.id);
      return cap as I;
    },
  };
}

test("repo.commit saves with the given or default message", async () => {
  const messages: string[] = [];
  const save = async (m: string) => {
    messages.push(m);
    return m !== "none";
  };
  expect(await repoCommitAction.run(ctxOf({ save }, { message: "hello" }))).toMatchObject({
    kind: "success",
    outputs: { committed: true },
  });
  expect(await repoCommitAction.run(ctxOf({ save }))).toMatchObject({ kind: "success" });
  expect(await repoCommitAction.run(ctxOf({ save }, { message: "none" }))).toMatchObject({
    detail: "nothing to commit",
    outputs: { committed: false },
  });
  expect(messages).toEqual(["hello", "quest: save", "none"]);
});

test("repo.push and repo.rebase halt when the repo capability reports a conflict", async () => {
  expect(await repoPushAction.run(ctxOf({}))).toMatchObject({ kind: "success", outputs: { pushed: true } });
  expect(await repoPushAction.run(ctxOf({ publish: async () => false }))).toMatchObject({ kind: "halt" });
  expect(await repoRebaseAction.run(ctxOf({}))).toMatchObject({ kind: "success", outputs: { rebased: true } });
  expect(await repoRebaseAction.run(ctxOf({ update: async () => false }))).toMatchObject({ kind: "halt" });
});

test("every repo action fails clearly on a quest without a repository", async () => {
  const none = { available: () => false };
  for (const action of [repoCommitAction, repoPushAction, repoRebaseAction]) {
    const result = await action.run(ctxOf(none));
    expect(result).toMatchObject({ kind: "fail" });
    expect(result.detail).toContain("needs a quest with a repository");
  }
});

test("repo.diff exposes the workspace diff as an output and is empty without a repository", async () => {
  expect(await repoDiffAction.run(ctxOf({ diff: async () => "a\nb" }))).toMatchObject({ kind: "success", outputs: { diff: "a\nb" } });
  expect(await repoDiffAction.run(ctxOf({ diff: async () => "" }))).toMatchObject({
    kind: "success",
    detail: "no changes",
    outputs: { diff: "" },
  });
  expect(await repoDiffAction.run(ctxOf({ available: () => false }))).toMatchObject({ kind: "success", outputs: { diff: "" } });
});
