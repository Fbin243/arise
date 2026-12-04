import { expect, test } from "bun:test";
import { BUILD, setup } from "../recovery/test-support.js";
import { captureTelemetry } from "../telemetry/test-support.js";

test("a quest run emits step and agent spans whose log lines carry the correlation fields", async () => {
  const cap = captureTelemetry();
  const t = setup({ pipelineYaml: BUILD, telemetry: cap.telemetry });
  await t.dispatcher.idle();
  await t.worker.idle();
  const stepSpans = cap.spans.filter((s) => s.name === "step.run");
  expect(stepSpans.map((s) => s.attributes["step.id"])).toEqual(["build", "check"]);
  expect(stepSpans.map((s) => s.attributes["step.outcome"])).toEqual(["success", "success"]);
  const agent = cap.spans.find((s) => s.name === "agent.run");
  expect(agent?.attributes).toMatchObject({
    "agent.id": "worker",
    "agent.model": "test/work",
    "agent.runtime": "opencode",
    "quest.id": t.questId,
  });
  expect(agent?.attributes["agent.cost_usd"]).toBe(0.1);

  const started = cap.lines.filter((l) => l.message === "step started");
  expect(started.map((l) => l.bindings.step_id)).toEqual(["build", "check"]);
  for (const line of started) {
    expect(line.bindings).toMatchObject({ quest_id: t.questId, attempt: 1 });
    expect(line.bindings.run_id).toMatch(/^[0-9a-f-]{36}$/);
  }
  const agentLine = cap.lines.find((l) => l.message === "agent run finished");
  expect(agentLine?.bindings).toMatchObject({ quest_id: t.questId, step_id: "build", attempt: 1 });
  expect(agentLine?.bindings.run_id).toContain(":build:");
  expect(agentLine?.bindings.run_id).not.toBe(started[0]?.bindings.run_id);
});

test("the runtime that ran an agent is remembered with its session", async () => {
  const t = setup({ pipelineYaml: BUILD });
  await t.dispatcher.idle();
  const sessions = t.store.agentSessions.ofQuest(t.questId);
  expect(sessions.length).toBeGreaterThan(0);
  expect(sessions.every((s) => s.runtime === "opencode")).toBe(true);
  expect(sessions.map((s) => s.sessionId)).toContain(`s-${t.questId}`);
});

test("a failed step is logged as a warning and marks the span as failed", async () => {
  const cap = captureTelemetry();
  const t = setup({ pipelineYaml: BUILD, telemetry: cap.telemetry, opts: { throwOnAgent: "worker" } });
  await t.dispatcher.idle();
  const failed = cap.lines.find((l) => l.message === "step failed");
  expect(failed?.level).toBe("warn");
  expect(failed?.bindings).toMatchObject({ quest_id: t.questId, step_id: "build" });
  expect(cap.spans.find((s) => s.name === "step.run")?.error).toContain("worker crashed");
});

test("step boundaries record independent workspace ranges, including failed outcomes", async () => {
  const t = setup({ pipelineYaml: BUILD });
  let counter = 0;
  t.fake.ports.repo.headSha = async () => `revision-${++counter}`;
  await t.dispatcher.idle();
  const ranges = t.store.questEvents.list(t.questId).filter((event) => event.kind === "workspace.range");
  expect(ranges).toHaveLength(2);
  expect(JSON.parse(ranges[0]?.detail ?? "{}")).toMatchObject({ stepId: "build", before: "revision-1", after: "revision-2" });
  expect(JSON.parse(ranges[1]?.detail ?? "{}")).toMatchObject({ stepId: "check", before: "revision-3", after: "revision-4" });
  const failed = setup({ pipelineYaml: BUILD, opts: { throwOnAgent: "worker" } });
  failed.fake.ports.repo.headSha = () => Promise.reject(new Error("unavailable"));
  await failed.dispatcher.idle();
  const range = failed.store.questEvents.list(failed.questId).find((event) => event.kind === "workspace.range");
  expect(JSON.parse(range?.detail ?? "{}")).toMatchObject({ stepId: "build", before: null, after: null });
  expect(failed.status()["build"]).toBe("fail");
});
