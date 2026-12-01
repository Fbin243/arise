import { afterEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ready, startOnboarding, stopOnboarding, type OnboardingFixture } from "./fixtures/agent-onboarding.js";
import { completedWorkflow, workflowCli, workflowData, workflowMcp } from "./fixtures/agent-workflow.js";
import type { ApprovalRequest } from "../packages/mcp/src/tools.js";

const fixtures: OnboardingFixture[] = [];

afterEach(async () => {
  for (const instance of fixtures.splice(0)) await stopOnboarding(instance);
}, 10000);

test("real authenticated daemon retains nested ingress facts and refuses contradictory MCP signals locally", async () => {
  const fixture = await startOnboarding();
  fixtures.push(fixture);
  await ready(fixture);
  const approvals: ApprovalRequest[] = [];
  const saved = {
    kind: "pipelines",
    id: "nested-input",
    scope: "user",
    value: { steps: [{ id: "record", uses: "facts.set", with: { values: { verified: true } } }] },
  };
  const request = {
    text: "nested ingress",
    source: "fixture",
    pipeline: "nested-input",
    labels: { empty: "", unicode: "雪", constructor: "literal" },
    headers: { "x-fixture": "", constructor: "literal" },
    query: { q: "a/b?x=1&y=2", empty: "" },
    facts: { nested: { values: [false, 0, "", null, { "a/b": "雪" }] }, empty: {} },
    body: { values: [false, null, { empty: [] }] },
    mode: "autonomous",
    key: "nested-ingress-once",
  };
  const origin = `http://127.0.0.1:${fixture.port}`;
  const approved = [
    { operation: "registry_pipelines_save", input: saved },
    { operation: "request_submit", input: request },
  ];
  const mcp = await workflowMcp(fixture, {
    approve: async (decision) => {
      approvals.push(decision);
      return (
        decision.target === origin &&
        approved.some((item) => item.operation === decision.operation && JSON.stringify(item.input) === JSON.stringify(decision.input))
      );
    },
  });
  try {
    expect(await workflowData(mcp.client, "arise_registry_save", saved)).toMatchObject({ ok: true });
    const accepted = await workflowData(mcp.client, "arise_request_submit", request);
    const id = accepted["id"];
    if (typeof id !== "string") throw new Error("Missing native quest identity");
    const detail = await completedWorkflow(mcp.client, id);
    expect(detail).toMatchObject({ status: "cleared", costUsd: 0, sessions: [], facts: { ...request.facts, verified: true } });
    expect(await workflowData(mcp.client, "arise_request_submit", request)).toMatchObject({ id });
    const before = { calls: mcp.calls.length, approvals: approvals.length };
    const rejected = await mcp.client.callTool({
      name: "arise_quest_signal",
      arguments: { id, signal: { kind: "stop", quest: "different-quest", reason: "fixture mismatch" } },
    });
    expect(rejected.isError).toBe(true);
    expect(rejected.structuredContent).toMatchObject({ error: { httpStatus: 400 } });
    expect({ calls: mcp.calls.length, approvals: approvals.length }).toEqual(before);
    expect(mcp.calls.some((call) => /\/providers\/|\/agents\/ask|\/scripts\/test/.test(call.path))).toBe(false);
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 30000);

test("spawned JSON CLI validates nested maps before consent and never treats an input confirmation as authority", async () => {
  const fixture = await startOnboarding();
  fixtures.push(fixture);
  await ready(fixture);
  const path = join(fixture.root, "request.json");
  for (const extra of [{ labels: { nested: {} } }, { headers: { values: [1] } }, { query: { count: false } }, { confirm: true }]) {
    await writeFile(path, JSON.stringify({ text: "task", ...extra }));
    const result = await workflowCli(fixture, ["quest", "submit", "--input", path]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(result.stderr).toBe("");
  }
  await writeFile(path, '{"text":"task","facts":{"nested":[1e400]}}');
  const overflow = await workflowCli(fixture, ["quest", "submit", "--input", path]);
  expect(overflow.code).toBe(1);
  expect(JSON.parse(overflow.stdout)).toMatchObject({ error: { code: "INVALID_INPUT" } });
  await writeFile(path, JSON.stringify({ text: "task", facts: { nested: [0, false, null] }, body: false }));
  const denied = await workflowCli(fixture, ["quest", "submit", "--input", path]);
  expect(denied.code).toBe(1);
  expect(JSON.parse(denied.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED", operation: "request_submit" } });
}, 30000);
