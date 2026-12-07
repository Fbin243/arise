import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ready, startOnboarding, stopOnboarding, type OnboardingFixture } from "./fixtures/agent-onboarding.js";
import { completedWorkflow, workflowCli, workflowData, workflowMcp } from "./fixtures/agent-workflow.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

const fixtures: OnboardingFixture[] = [];

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await stopOnboarding(fixture);
}, 10000);

async function start() {
  const fixture = await startOnboarding();
  fixtures.push(fixture);
  await ready(fixture);
  return fixture;
}

test("public health does not turn a wrong-token onboarding session into authenticated readiness", async () => {
  const fixture = await start();
  const wrong = { ...fixture, env: { ...fixture.env, ARISE_API_TOKEN: "fixture-wrong-api-token" } };
  const health = await workflowCli(wrong, ["system", "health"]);
  expect(health.code).toBe(0);
  expect(JSON.parse(health.stdout)).toEqual({ data: { ok: true } });
  for (const args of [
    ["system", "status"],
    ["quest", "page", "--limit", "1"],
  ]) {
    const denied = await workflowCli(wrong, args);
    expect(denied.code).toBe(1);
    expect(JSON.parse(denied.stdout)).toMatchObject({ error: { httpStatus: 401 } });
    expect(denied.stdout.trim().split("\n")).toHaveLength(1);
    expect(denied.stderr).toBe("");
    expect(denied.stdout).not.toContain("fixture-wrong-api-token");
  }
  const token = (await readFile(join(fixture.ariseHome, "state/api-token"), "utf8")).trim();
  expect(health.stdout + health.stderr).not.toContain(token);
  expect(await readFile(fixture.existingConfig, "utf8")).toContain("configVersion: 1");
  const authenticated = await workflowCli(fixture, ["system", "status"]);
  expect(authenticated.code).toBe(0);
  expect(JSON.parse(authenticated.stdout)).toMatchObject({ data: { ok: true, stop: false, janitor: { scope: "processes" } } });
}, 30000);

const gated = {
  description: "Require explicit fixture authority before writing the final fact.",
  steps: [
    { id: "gate", uses: "approval", with: { message: "Continue the isolated fixture?" } },
    { id: "record", uses: "facts.set", needs: ["gate"], with: { values: { authorized: true } } },
  ],
};

async function waiting(client: Client, id: string) {
  const deadline = Date.now() + 5000;
  let observed: Record<string, unknown> = {};
  while (Date.now() < deadline) {
    const detail = await workflowData(client, "arise_quest_get", { id });
    observed = { stage: detail["stage"], status: detail["status"], steps: detail["steps"], events: detail["events"] };
    if (detail["status"] === "awaiting_approval") return detail;
    if (detail["stage"] === "done") throw new Error("Approval fixture completed without its decision");
    await Bun.sleep(25);
  }
  throw new Error(`Approval fixture did not reach its human boundary: ${JSON.stringify(observed)}`);
}

test("real onboarding remains at the approval step until the quest decision is sent", async () => {
  const fixture = await start();
  const saved = { kind: "pipelines", id: "approval-boundary", scope: "user", value: gated };
  const request = { text: "Verify approval boundary", source: "fixture", pipeline: saved.id, key: "approval-boundary-once" };
  const setup = await workflowMcp(fixture);
  try {
    expect(await workflowData(setup.client, "arise_registry_save", saved)).toMatchObject({ ok: true });
    const accepted = await workflowData(setup.client, "arise_request_submit", request);
    const id = accepted["id"];
    if (typeof id !== "string") throw new Error("Missing accepted approval fixture ID");
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(await waiting(setup.client, id)).toMatchObject({
      stage: "gate",
      status: "awaiting_approval",
      costUsd: 0,
      sessions: [],
      steps: [
        { id: "gate", status: "wait", detail: "awaiting approval" },
        { id: "record", status: "pending", attempts: 0 },
      ],
    });
    const decision = { id, choice: "approve", note: "Exact isolated fixture authority" };
    const blocked = await workflowData(setup.client, "arise_quest_get", { id });
    expect(blocked["stage"]).toBe("gate");
    expect(blocked["facts"]).not.toHaveProperty("authorized");
    expect(blocked["events"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "approval_requested", detail: "Continue the isolated fixture?" })]),
    );
    expect(await workflowData(setup.client, "arise_quest_decide", decision)).toEqual({ ok: true });
    expect(await completedWorkflow(setup.client, id)).toMatchObject({
      id,
      status: "done",
      facts: { authorized: true },
      costUsd: 0,
      sessions: [],
    });
  } finally {
    await setup.client.close();
    await setup.server.close();
  }
}, 30000);
