import { expect, test } from "bun:test";
import type { Agent } from "../registry/schemas/agent.js";
import { setup } from "../recovery/test-support.js";
import type { AgentLink } from "../repo-port.js";
import { afterAgent, agentCall, aroundAgent } from "./agent-links.js";

const YAML = "steps:\n  - { id: a, uses: script, with: { shell: ok } }\n";
const RESULT = { sessionId: "s", text: "t", costUsd: 0, tokens: 0 };

test("builds an agent call that says whether the agent writes", () => {
  const worker = { id: "worker", permissions: { workspace: "write" as const } };
  const scout = { id: "scout", permissions: { workspace: "read" as const } };
  const input = { questId: "q", stepId: "s", directory: "/d", checkpoint: "msg" };
  expect(agentCall(worker as Agent, input)).toEqual({
    questId: "q",
    stepId: "s",
    agent: "worker",
    write: true,
    dir: "/d",
    checkpoint: "msg",
  });
  expect(agentCall(scout as Agent, input).write).toBe(false);
});

test("wraps the runtime call with every around link, outermost first, and runs after links in order", async () => {
  const t = setup({ pipelineYaml: YAML });
  const d = t.pipeline.engineDeps;
  const trail: string[] = [];
  const link = (id: string): AgentLink => ({
    id,
    around: async (_call, run) => {
      trail.push(`${id}:in`);
      const out = await run();
      trail.push(`${id}:out`);
      return out;
    },
    after: async () => void trail.push(`${id}:after`),
  });
  d.ports.repo = { ...d.ports.repo, links: [link("one"), { id: "plain" }, link("two")] };
  const call = { questId: t.questId, stepId: "a", agent: "worker", write: true, dir: "/d", checkpoint: undefined };
  const out = await aroundAgent(d, call, async () => {
    trail.push("run");
    return RESULT;
  });
  expect(out).toBe(RESULT);
  await afterAgent(d, call);
  expect(trail).toEqual(["one:in", "two:in", "run", "two:out", "one:out", "one:after", "two:after"]);
});

test("quests without a repo skip every link", async () => {
  const t = setup({ pipelineYaml: YAML });
  const d = t.pipeline.engineDeps;
  const trail: string[] = [];
  d.ports.repo = {
    ...d.ports.repo,
    links: [
      {
        id: "x",
        around: async (_c, run) => {
          trail.push("in");
          return run();
        },
        after: async () => void trail.push("after"),
      },
    ],
  };
  const bare = t.life.createQuest(null, "x", "p");
  const call = { questId: bare, stepId: "a", agent: "worker", write: true, dir: "/d", checkpoint: undefined };
  expect(await aroundAgent(d, call, async () => RESULT)).toBe(RESULT);
  await afterAgent(d, call);
  expect(trail).toEqual([]);
});
