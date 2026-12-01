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
  const checkpoints: (string | undefined)[] = [];
  const requests: { prompt: string; session?: string }[] = [];
  let existing: string | undefined;
  const rendered: string[] = [];
  const ctx = {
    with: { agent: "worker", prompt: "go", checkpoint: "see {{title}}", session: undefined as string | undefined },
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
          run: async (request: { checkpoint?: string; prompt: string; session?: string }) => {
            checkpoints.push(request.checkpoint);
            requests.push(request);
            return { text: "done" };
          },
        } as I;
      if (cap.id === caps.human.id) return { bail: async () => false } as I;
      if (cap.id === kernel.id)
        return {
          session: () => existing,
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
  ctx.with.session = "review";
  await agentAction.run(ctx);
  expect(requests.at(-1)).toMatchObject({ session: "review", prompt: "go\n\nagain" });
  existing = "named";
  await agentAction.run(ctx);
  expect(requests.at(-1)).toMatchObject({ session: "review", prompt: "again" });
  expect(agentAction.options.safeParse({ agent: "worker", prompt: "go", session: " " }).success).toBe(false);
});
