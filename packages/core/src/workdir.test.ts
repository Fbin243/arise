import { expect, test } from "bun:test";
import { planWorkdir } from "./workdir.js";

const base = { questId: "q1", hasRepo: false, hasAgentStep: false, root: "/home/workspaces" };

test("a quest with a repo works in the repo", () => {
  expect(planWorkdir({ ...base, hasRepo: true, hasAgentStep: true })).toEqual({ kind: "repo" });
  expect(planWorkdir({ ...base, hasRepo: true })).toEqual({ kind: "repo" });
});

test("a quest without a repo but with an agent step gets a scratch directory named after the quest", () => {
  expect(planWorkdir({ ...base, hasAgentStep: true })).toEqual({ kind: "scratch", dir: "/home/workspaces/q1" });
});

test("a quest without a repo and without an agent step gets no directory", () => {
  expect(planWorkdir(base)).toEqual({ kind: "none" });
});
