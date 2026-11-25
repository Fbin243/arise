import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { agentInfo, agentOf, applyAgentOverrides, resolveAgentId } from "./agents.js";
import { standardLayers } from "./load.js";
import { loadRegistries } from "./validate.js";
import { validateRegistries } from "./validate.js";
import { AgentSchema } from "./schemas/agent.js";

test("resolves aliases, skips disabled agents and applies overrides", () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "agents/planner.yaml": "model: test/a\naliases: [plan-alias]\n",
    "agents/reviewer.yaml": "model: test/a\nenabled: false\n",
  });
  const agents = loadRegistries(standardLayers(home, null)).agents;
  expect(resolveAgentId(agents, "plan-alias")).toBe("planner");
  expect(agentOf(agents, "planner")?.model).toBe("test/a");
  expect(agentOf(agents, "reviewer")).toBeUndefined();
  expect(agentInfo(agents, "planner")).toMatchObject({ id: "planner", permissions: { workspace: "read" } });
  const over = applyAgentOverrides(agents, { "plan-alias": { model: "openai/fast" } });
  expect(over.get("planner")?.value.model).toBe("openai/fast");
});

test("resolves config override before file model before the default model", () => {
  const home = tree({
    "agents/a.yaml": "model: test/file\naliases: [alias-a]\n",
    "agents/b.yaml": "{}\n",
  });
  const agents = loadRegistries(standardLayers(home, null), { b: { model: "test/override" } }).agents;
  const resolved = applyAgentOverrides(agents, { "alias-a": { model: "test/config" } }, "test/default");
  expect(resolved.get("a")?.value.model).toBe("test/config");
  expect(resolved.get("b")?.value.model).toBe("test/override");
  expect(applyAgentOverrides(agents, {}, "test/default").get("a")?.value.model).toBe("test/file");
  const missing = new Map([
    ["c", { id: "c", source: "user" as const, path: "agents/c.yaml", enabled: true, value: { ...AgentSchema.parse({}), id: "c" } }],
  ]);
  expect(applyAgentOverrides(missing, {}, "test/default").get("c")?.value.model).toBe("test/default");
  expect(agentInfo(missing, "c")).toBeUndefined();
});

test("reports enabled agents without a model and skips disabled ones", () => {
  const home = tree({ "agents/a.yaml": "{}\n" });
  expect(() => loadRegistries(standardLayers(home, null))).toThrow("agent a needs a model: set model in config.yaml");
  expect(loadRegistries(standardLayers(home, null), {}, undefined, "test/default").agents.get("a")?.value.model).toBe("test/default");
  const empty = loadRegistries(standardLayers(tree({}), null));
  const unresolved = applyAgentOverrides(empty.agents, { a: { role: "worker" } });
  expect(validateRegistries({ ...empty, agents: unresolved }, undefined, { requireModel: false })).toEqual([]);
  const disabled = tree({ "agents/a.yaml": "enabled: false\n" });
  expect(validateRegistries(loadRegistries(standardLayers(disabled, null)))).toEqual([]);
});
