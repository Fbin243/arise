import { afterEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ready, startOnboarding, stopOnboarding, type OnboardingFixture } from "./fixtures/agent-onboarding.js";
import { completedWorkflow, workflowCli, workflowData, workflowMcp } from "./fixtures/agent-workflow.js";

const fixtures: OnboardingFixture[] = [];

afterEach(async () => {
  for (const instance of fixtures.splice(0)) await stopOnboarding(instance);
}, 10000);

test("real authenticated daemon retains nested ingress facts and refuses contradictory MCP signals locally", async () => {
  const fixture = await startOnboarding();
  fixtures.push(fixture);
  await ready(fixture);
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
  const mcp = await workflowMcp(fixture);
  try {
    expect(await workflowData(mcp.client, "arise_registry_save", saved)).toMatchObject({ ok: true });
    const accepted = await workflowData(mcp.client, "arise_request_submit", request);
    const id = accepted["id"];
    if (typeof id !== "string") throw new Error("Missing native quest identity");
    const detail = await completedWorkflow(mcp.client, id);
    expect(detail).toMatchObject({ status: "cleared", costUsd: 0, sessions: [], facts: { ...request.facts, verified: true } });
    expect(await workflowData(mcp.client, "arise_request_submit", request)).toMatchObject({ id });
    const before = { calls: mcp.calls.length };
    const rejected = await mcp.client.callTool({
      name: "arise_quest_signal",
      arguments: { id, signal: { kind: "stop", quest: "different-quest", reason: "fixture mismatch" } },
    });
    expect(rejected.isError).toBe(true);
    expect(rejected.structuredContent).toMatchObject({ error: { httpStatus: 400 } });
    expect({ calls: mcp.calls.length }).toEqual(before);
    expect(mcp.calls.some((call) => /\/providers\/|\/agents\/ask|\/scripts\/test/.test(call.path))).toBe(false);
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 90000);

test("spawned JSON CLI validates nested maps before dispatch and runs valid submissions directly", async () => {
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
  const submitted = await workflowCli(fixture, ["quest", "submit", "--input", path]);
  expect(JSON.parse(submitted.stdout)).not.toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
}, 90000);
