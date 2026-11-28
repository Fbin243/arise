import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS } from "@arise/sdk/ports";
import { agentDef } from "../__tests__/automation.js";
import { capsOfRuntime, needsOfAgent, runtimeProblems } from "./capabilities.js";

function agent(extra: Record<string, unknown> = {}) {
  return agentDef({ id: "a", model: "p/m", ...extra });
}

test("only the installed runtime has built-in capabilities", () => {
  expect(capsOfRuntime("opencode")).toEqual(FULL_RUNTIME_CAPS);
  expect(capsOfRuntime("ghost")).toBeUndefined();
});

test("write agents need conversation; mcps need mcp", () => {
  expect(needsOfAgent(agent())).toEqual([]);
  expect(needsOfAgent(agent({ permissions: { workspace: "write" } }))).toEqual(["conversation"]);
  expect(needsOfAgent(agent({ mcps: ["docs"] }))).toEqual(["mcp"]);
});

test("reports missing capabilities and unknown runtimes", () => {
  expect(runtimeProblems(agent({ runtime: "ghost" }), undefined)).toEqual(['unknown runtime "ghost"']);
  const limited = { ...FULL_RUNTIME_CAPS, mcp: false };
  expect(runtimeProblems(agent({ runtime: "limited", mcps: ["docs"] }), limited)).toEqual([
    "runtime limited does not support mcp (required by agent a)",
  ]);
  expect(runtimeProblems(agent({ runtime: "opencode" }), FULL_RUNTIME_CAPS)).toEqual([]);
});
