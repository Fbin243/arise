import { expect, test } from "bun:test";
import { type Capability, caps } from "@arise/sdk/plugin";
import { kernel } from "../exec/kernel-cap.js";
import { agentAction } from "./agent.js";

test("agent action is write-unsafe unless the agent is read-only", () => {
  expect(agentAction.id).toBe("agent");
  expect(
    agentAction.parallelSafe({ agent: "worker" }, { agent: () => ({ id: "worker", model: "m", permissions: { workspace: "write" } }) }),
  ).toBe(false);
  expect(
    agentAction.parallelSafe({ agent: "scout" }, { agent: () => ({ id: "scout", model: "m", permissions: { workspace: "read" } }) }),
  ).toBe(true);
  expect(agentAction.options.parse({ agent: "planner", prompt: "go" })).toHaveProperty("agent", "planner");
});

test("renders the input checkpoint once and does not re-render an already resolved checkpoint", async () => {
  let result: { text: string; output?: unknown } = { text: "done" };
  const checkpoints: (string | undefined)[] = [];
  const rendered: string[] = [];
  const ctx = {
    with: { agent: "worker", prompt: "go", checkpoint: "see {{title}}" },
    config: {},
    quest: {
      id: "q",
      repoId: "r",
      repoPath: "/repo",
      title: "do it",
      prompt: "do it",
      ref: "arise/q",
      workdir: "/wt",
      pipeline: "p",
      sessionId: null,
      stage: "s",
      fixLoops: 0,
      needsHuman: false,
    },
    step: { id: "b", stage: "b", rules: { fail: false, revise: false, timeout: false } },
    input: undefined as { prompt: string; checkpoint?: string } | undefined,
    entering: true,
    facts: { get: () => undefined, all: () => ({}) },
    steps: {},
    signal: new AbortController().signal,
    use: <I>(cap: Capability<I>): I => {
      if (cap.id === caps.agents.id)
        return {
          info: () => ({ id: "worker", name: "worker", model: "m", permissions: { workspace: "write" } }),
          run: async (request: { checkpoint?: string }) => {
            checkpoints.push(request.checkpoint);
            return result;
          },
        } as I;
      if (cap.id === caps.human.id) return { bail: async () => false } as I;
      if (cap.id === kernel.id)
        return {
          render: async (template: string) => {
            rendered.push(template);
            return template.replaceAll("{{title}}", "do it");
          },
        } as I;
      throw new Error(cap.id);
    },
  };
  await agentAction.run(ctx);
  expect(checkpoints).toEqual(["see {{title}}"]);
  expect(rendered).toEqual([]);
  checkpoints.length = 0;
  ctx.input = { prompt: "again", checkpoint: "fix {{title}}" };
  await agentAction.run(ctx);
  expect(checkpoints).toEqual(["fix do it"]);
  expect(rendered).toEqual(["fix {{title}}"]);
  result = { text: `${"x".repeat(2990)}TAIL` };
  expect(await agentAction.run(ctx)).toMatchObject({ detail: result.text, outputs: { text: result.text } });
  result = { text: `${"漢🙂".repeat(3000)}TAIL`, output: { valid: true } };
  const structured = {
    ...ctx,
    with: {
      ...ctx.with,
      outputs: { type: "object", properties: { valid: { type: "boolean" } }, required: ["valid"], additionalProperties: false },
    },
  };
  expect(await agentAction.run(structured)).toMatchObject({ detail: result.text, outputs: { valid: true } });
});
