import { afterEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { onboardingPipeline, ready, startOnboarding, stopOnboarding, type OnboardingFixture } from "./fixtures/agent-onboarding.js";
import { completedWorkflow, workflowCli, workflowCliTimeout, workflowData, workflowMcp } from "./fixtures/agent-workflow.js";

const fixtures: OnboardingFixture[] = [];
const submissionTestTimeout = workflowCliTimeout + 75_000;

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
    expect(detail).toMatchObject({ status: "done", costUsd: 0, sessions: [], facts: { ...request.facts, verified: true } });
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

test.each([
  ["nested label", '{"text":"task","labels":{"nested":{}}}'],
  ["array header", '{"text":"task","headers":{"values":[1]}}'],
  ["boolean query value", '{"text":"task","query":{"count":false}}'],
  ["confirmation flag", '{"text":"task","confirm":true}'],
  ["numeric overflow", '{"text":"task","facts":{"nested":[1e400]}}'],
])(
  "spawned JSON CLI rejects %s before dispatch",
  async (_name, input) => {
    const fixture = await startOnboarding();
    fixtures.push(fixture);
    await ready(fixture);
    const path = join(fixture.root, "request.json");
    await writeFile(path, input);
    const result = await workflowCli(fixture, ["quest", "submit", "--input", path], workflowCliTimeout);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(result.stderr).toBe("");
  },
  submissionTestTimeout,
);

test(
  "spawned JSON CLI sends a valid nested submission directly",
  async () => {
    const fixture = await startOnboarding(undefined, { "pipelines/setup-smoke.yaml": JSON.stringify(onboardingPipeline) });
    fixtures.push(fixture);
    await ready(fixture);
    const path = join(fixture.root, "request.json");
    await writeFile(
      path,
      JSON.stringify({ text: "task", pipeline: onboardingPipeline.id, facts: { nested: [0, false, null] }, body: false }),
    );
    const submitted = await workflowCli(fixture, ["quest", "submit", "--input", path], workflowCliTimeout);
    expect(submitted.code, submitted.stdout).toBe(0);
    expect(JSON.parse(submitted.stdout)).toMatchObject({ data: { id: expect.any(String), pipeline: onboardingPipeline.id } });
  },
  submissionTestTimeout,
);
