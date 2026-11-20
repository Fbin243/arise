import { expect, test } from "bun:test";
import { LLM_RUNTIME_CAPS } from "@arise/sdk/ports";
import { AgentSchema } from "../registry/schemas.js";
import { capsOfRuntime, needsOfAgent, runtimeProblems } from "./capabilities.js";
import type { Registries } from "../registry/load.js";

function agent(extra: Record<string, unknown> = {}) {
  return AgentSchema.parse({ id: "a", model: "p/m", ...extra });
}

test("builtin llm lacks tools and mcp", () => {
  const empty = { runtimes: new Map() } as Registries;
  expect(capsOfRuntime(empty, "llm")).toEqual(LLM_RUNTIME_CAPS);
  expect(capsOfRuntime(empty, "ghost")).toBeUndefined();
});

test("write agents need conversation; mcps need mcp", () => {
  expect(needsOfAgent(agent())).toEqual([]);
  expect(needsOfAgent(agent({ permissions: { workspace: "write" } }))).toEqual(["conversation"]);
  expect(needsOfAgent(agent({ mcps: ["docs"] }))).toEqual(["mcp"]);
});

test("reports missing capabilities and unknown runtimes", () => {
  expect(runtimeProblems(agent({ runtime: "ghost" }), undefined)).toEqual(['unknown runtime "ghost"']);
  expect(runtimeProblems(agent({ runtime: "llm", mcps: ["docs"] }), LLM_RUNTIME_CAPS)).toEqual([
    "runtime llm does not support mcp (required by agent a)",
  ]);
  expect(runtimeProblems(agent({ runtime: "llm" }), LLM_RUNTIME_CAPS)).toEqual([]);
});
