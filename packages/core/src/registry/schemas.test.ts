import { expect, test } from "bun:test";
import { AgentSchema, PipelineSchema, REGISTRY_KINDS, SCHEMAS, StepSchema } from "./schemas.js";

test("agents default to read-only workspace access on the opencode runtime", () => {
  const agent = AgentSchema.parse({ id: "a", model: "p/m" });
  expect(agent).toMatchObject({ runtime: "opencode", permissions: { workspace: "read" }, enabled: true, fallbackModels: [] });
  expect(agent.runtimeOptions.opencode.tools).toEqual({});
  expect(
    AgentSchema.parse({ id: "b", model: "p/m", runtimeOptions: { opencode: { tools: { bash: false } } } }).runtimeOptions.opencode.tools,
  ).toEqual({
    bash: false,
  });
  expect(
    AgentSchema.parse({ id: "c", model: "p/m", runtimeOptions: { opencode: { tools: ["search"] } } }).runtimeOptions.opencode.tools,
  ).toEqual({
    search: true,
  });
  expect(AgentSchema.safeParse({ id: "a", model: "m", permissions: { workspace: "root" } }).success).toBe(false);
});

test("steps are strict and fold the legacy changes rule into revise", () => {
  const step = StepSchema.parse({ id: "s", uses: "agent", on: { changes: { goto: "build", checkpoint: "amend" } } });
  expect(step.on.revise).toMatchObject({ goto: "build", checkpoint: "amend", prompt: "{{detail}}" });
  expect(step.on.fail).toBeUndefined();
  expect(StepSchema.safeParse({ id: "s", uses: "agent", extra: 1 }).success).toBe(false);
  expect(StepSchema.safeParse({ id: "s", uses: "agent", on: { fail: { goto: "a" }, bogus: {} } }).success).toBe(false);
});

test("pipelines need at least one step and every registry kind has a schema", () => {
  expect(PipelineSchema.safeParse({ id: "p", steps: [] }).success).toBe(false);
  expect(PipelineSchema.parse({ id: "p", steps: [{ id: "a", uses: "script" }] }).enabled).toBe(true);
  expect(Object.keys(SCHEMAS).sort()).toEqual([...REGISTRY_KINDS].sort());
});
