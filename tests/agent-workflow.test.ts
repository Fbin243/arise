import { afterEach, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ready, startOnboarding, stopOnboarding, type OnboardingFixture } from "./fixtures/agent-onboarding.js";
import { completedWorkflow, workflowCli, workflowData, workflowMcp, workflowObject } from "./fixtures/agent-workflow.js";
import type { ApprovalRequest } from "../packages/mcp/src/tools.js";

const fixtures: OnboardingFixture[] = [];

afterEach(async () => {
  for (const instance of fixtures.splice(0)) await stopOnboarding(instance);
}, 10000);

async function fixture() {
  const result = await startOnboarding();
  fixtures.push(result);
  await ready(result);
  return result;
}

async function example() {
  const text = await readFile(new URL("../defaults/agent-skills/arise-pipelines/references/pipelines.md", import.meta.url), "utf8");
  const raw = /```yaml\n([\s\S]*?)```/.exec(text)?.[1];
  if (raw === undefined) throw new Error("Shipped deterministic skill example is missing");
  return raw;
}

function exactApproval(origin: string, approved: { operation: string; input: Record<string, unknown> }[]) {
  const decisions: ApprovalRequest[] = [];
  return {
    decisions,
    approve: async (request: ApprovalRequest) => {
      decisions.push(request);
      return (
        request.target === origin &&
        approved.some((item) => item.operation === request.operation && JSON.stringify(item.input) === JSON.stringify(request.input))
      );
    },
  };
}

test("shipped facts-only skill example runs end-to-end through real authenticated MCP with exact fixture approvals", async () => {
  const input = await fixture();
  const raw = await example();
  const saved = { kind: "pipelines", id: "skill-example", scope: "user", raw };
  const validation = { kind: "pipelines", id: "skill-example" };
  const request = { text: "Verify shipped skill example", source: "fixture", pipeline: "skill-example", key: "skill-example-once" };
  const authority = exactApproval(`http://127.0.0.1:${input.port}`, [
    { operation: "registry_pipelines_save", input: saved },
    { operation: "registry_pipelines_test", input: validation },
    { operation: "request_submit", input: request },
  ]);
  const mcp = await workflowMcp(input, { approve: authority.approve });
  try {
    expect(await workflowData(mcp.client, "arise_system_status")).toEqual({ ok: true, stop: false });
    expect(await workflowData(mcp.client, "arise_registry_save", saved)).toMatchObject({ ok: true });
    const document = await workflowData(mcp.client, "arise_registry_get", { kind: "pipelines", id: "skill-example" });
    expect(document).toMatchObject({
      id: "skill-example",
      source: "user",
      problems: [],
      doc: { steps: [{ id: "ready", uses: "facts.set", with: { values: { result: "ready" } } }] },
    });
    expect(document["path"]).toBe(join(input.ariseHome, "pipelines/skill-example.yaml"));
    expect(await workflowData(mcp.client, "arise_registry_validate", { scope: "user" })).toMatchObject({ ok: true, problems: [] });
    expect(await workflowData(mcp.client, "arise_registry_test", validation)).toMatchObject({ ok: true });
    const accepted = await workflowData(mcp.client, "arise_request_submit", request);
    const id = accepted["id"];
    if (typeof id !== "string") throw new Error("Missing accepted full quest identity");
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(await workflowData(mcp.client, "arise_request_submit", request)).toMatchObject({ id });
    expect(await completedWorkflow(mcp.client, id)).toMatchObject({
      id,
      status: "cleared",
      costUsd: 0,
      sessions: [],
      facts: { result: "ready" },
    });
    expect(await workflowData(mcp.client, "arise_quest_identity_resolve", { prefix: id.slice(0, 12) })).toEqual({ id });
    const page = await workflowData(mcp.client, "arise_quest_summary_page", { limit: 1 });
    expect(page).toMatchObject({
      items: [{ id, displayScope: "quest", displayComplete: false }],
      truncated: false,
      examined: 1,
      scanLimit: 2,
      searchMode: "candidate-window",
    });
    expect(authority.decisions.map((decision) => decision.operation)).toEqual([
      "registry_pipelines_save",
      "registry_pipelines_test",
      "request_submit",
      "request_submit",
    ]);
    expect(mcp.calls.some((call) => call.path === "/api/quests")).toBe(false);
    expect(mcp.calls.some((call) => /\/providers\/|\/agents\/ask|\/scripts\/test/.test(call.path))).toBe(false);
    const token = (await readFile(join(input.ariseHome, "state/api-token"), "utf8")).trim();
    expect(JSON.stringify({ document, accepted, page, decisions: authority.decisions })).not.toContain(token);
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 30000);

test("onboarding stops before mutation without a trusted approval channel and never treats tool input as consent", async () => {
  const input = await fixture();
  const mcp = await workflowMcp(input);
  try {
    const raw = await example();
    const denied = await mcp.client.callTool({
      name: "arise_registry_save",
      arguments: { kind: "pipelines", id: "denied", scope: "user", raw },
    });
    expect(denied.isError).toBe(true);
    expect(denied.structuredContent).toMatchObject({ error: { httpStatus: 403, needsConfirm: true } });
    expect(mcp.calls).toEqual([]);
    const submission = await mcp.client.callTool({
      name: "arise_request_submit",
      arguments: { text: "Do not execute", source: "fixture", pipeline: "denied" },
    });
    expect(submission.isError).toBe(true);
    expect(mcp.calls).toEqual([]);
    const extra = await mcp.client.callTool({
      name: "arise_request_submit",
      arguments: { text: "Do not execute", source: "fixture", confirm: true },
    });
    expect(extra.isError).toBe(true);
    expect(mcp.calls).toEqual([]);
    expect(await Bun.file(join(input.ariseHome, "pipelines/denied.yaml")).exists()).toBe(false);
    const diagnostics = await mcp.client.callTool({ name: "arise_doctor_get", arguments: {} });
    expect(diagnostics.structuredContent).toMatchObject({ error: { httpStatus: 403, needsConfirm: true } });
    expect(mcp.calls).toEqual([]);
    expect(await workflowData(mcp.client, "arise_system_health")).toEqual({ ok: true });
    const unknown = await mcp.client.callTool({ name: "arise_quest_identity_resolve", arguments: { prefix: "missing" } });
    expect(unknown.structuredContent).toMatchObject({ error: { code: "QUEST_NOT_FOUND", httpStatus: 404 } });
    expect(mcp.calls.every((call) => call.method === "GET")).toBe(true);
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 30000);

test("real-daemon CLI streams and page reads remain bounded and reconnect without a replay claim", async () => {
  const input = await fixture();
  const page = await workflowCli(input, ["quest", "page", "--limit", "1"]);
  expect(page.code).toBe(0);
  expect(JSON.parse(page.stdout)).toMatchObject({ data: { items: [], truncated: false, scanLimit: 2 } });
  expect(page.stderr).toBe("");
  for (const args of [["events"], ["logs", "stream", "--level", "fatal"], ["logs", "--level", "fatal"], ["events"]]) {
    const result = await workflowCli(input, [...args, "--follow", "--timeout", "1", "--max-events", "1"]);
    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    const frames: unknown[] = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: "event", event: "ready" });
    expect(frames[1]).toMatchObject({ type: "summary", count: 1, truncated: true, timedOut: false });
    expect(result.stderr).toBe("");
    expect(result.stdout.length).toBeLessThan(65536);
  }
  const status = await workflowCli(input, ["system", "status"]);
  expect(JSON.parse(status.stdout)).toEqual({ data: { ok: true, stop: false } });
  const mcp = await workflowMcp(input);
  try {
    for (const name of ["arise_events_observe", "arise_daemon_logs_observe"]) {
      expect(await workflowData(mcp.client, name, { maxEvents: 1, timeoutSec: 1 })).toEqual({
        events: [{ event: "ready", data: {} }],
        truncated: true,
        timedOut: false,
      });
    }
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 30000);

test("full CLI previews an existing version-verified client config privately but JSON cannot approve its write", async () => {
  const input = await fixture();
  const path = join(input.home, "existing client.jsonc");
  const source = '{\n  // fixture-owned unrelated setting\n  "other": {"apiKey": "fixture-client-secret"}\n}\n';
  await writeFile(path, source);
  const args = ["agent", "connect", "--agent", "opencode", "--scope", "user", "--config", path, "--client-version", "2.3.2"];
  const preview = await workflowCli(input, [...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const data = workflowObject(workflowObject(JSON.parse(preview.stdout))["data"]);
  expect(data).toMatchObject({ applied: false, changed: true, configPath: path, supportedAdapter: true });
  expect(preview.stdout + preview.stderr).not.toContain("fixture-client-secret");
  const approval = data["approval"];
  if (typeof approval !== "string") throw new Error("Missing exact preview hash");
  const denied = await workflowCli(input, [...args, "--apply", "--approval", approval]);
  expect(denied.code).toBe(1);
  expect(JSON.parse(denied.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
  expect(await readFile(path, "utf8")).toBe(source);
  expect(denied.stdout + denied.stderr).not.toContain("fixture-client-secret");
  const unsupported = await workflowCli(input, [...args, "--client-version", "unverified", "--dry-run"]);
  expect(unsupported.code).toBe(0);
  expect(JSON.parse(unsupported.stdout)).toMatchObject({ data: { manual: true, supportedAdapter: false } });
}, 30000);

test("CLI unattended execution uses the selected home and revokes grants without a daemon restart", async () => {
  const input = await fixture();
  const configPath = join(input.ariseHome, "config.yaml");
  const original = await readFile(configPath, "utf8");
  const saved = { kind: "pipelines", id: "unattended-smoke", scope: "user", raw: await example() };
  const authority = exactApproval(`http://127.0.0.1:${input.port}`, [{ operation: "registry_pipelines_save", input: saved }]);
  const mcp = await workflowMcp(input, { approve: authority.approve });
  try {
    expect(await workflowData(mcp.client, "arise_registry_save", saved)).toMatchObject({ ok: true });
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
  const requestPath = join(input.root, "request.json");
  await writeFile(requestPath, JSON.stringify({ text: "Unattended smoke", pipeline: "unattended-smoke", source: "fixture" }));
  const args = ["quest", "submit", "--input", requestPath];
  await writeFile(join(input.home, ".arise/config.yaml"), `${original}\ncli:\n  unattendedOperations: [quest_start]\n`);
  const denied = await workflowCli(input, args);
  expect(denied.code).toBe(1);
  expect(JSON.parse(denied.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
  await writeFile(configPath, `${original}\ncli:\n  unattendedOperations: [quest_start]\n`);
  const accepted = await workflowCli(input, args);
  expect({ code: accepted.code, stderr: accepted.stderr, output: JSON.parse(accepted.stdout) }).toMatchObject({
    code: 0,
    stderr: "",
    output: { data: { id: expect.any(String) } },
  });
  expect(JSON.parse(accepted.stdout)).toMatchObject({ data: { id: expect.any(String) } });
  await writeFile(configPath, original);
  const revoked = await workflowCli(input, args);
  expect(revoked.code).toBe(1);
  expect(JSON.parse(revoked.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
  const doctor = await workflowCli(input, ["doctor", "get", "--cached"]);
  expect(doctor.code).toBe(0);
  expect(JSON.parse(doctor.stdout)).toHaveProperty("data");
}, 30000);
