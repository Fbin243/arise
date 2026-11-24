import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { agentInfo, agentOf, applyAgentOverrides, resolveAgentId } from "./agents.js";
import { standardLayers } from "./load.js";
import { loadRegistries } from "./validate.js";

test("resolves aliases, skips disabled agents and applies overrides", () => {
  const home = tree({
    "config.yaml": "configVersion: 2\n",
    "agents/planner.yaml": "model: test/a\naliases: [bellion]\n",
    "agents/reviewer.yaml": "model: test/a\nenabled: false\n",
  });
  const agents = loadRegistries(standardLayers(home, null)).agents;
  expect(resolveAgentId(agents, "bellion")).toBe("planner");
  expect(agentOf(agents, "planner")?.model).toBe("test/a");
  expect(agentOf(agents, "reviewer")).toBeUndefined();
  expect(agentInfo(agents, "planner")).toMatchObject({ id: "planner", permissions: { workspace: "read" } });
  const over = applyAgentOverrides(agents, { bellion: { model: "openai/fast" } });
  expect(over.get("planner")?.value.model).toBe("openai/fast");
});
