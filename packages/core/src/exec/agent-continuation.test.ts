import { expect, test } from "bun:test";
import { setup } from "../recovery/test-support.js";
import { agentConversation, continuationProblem, continueAgent, ContinuationBusy } from "./agent-continuation.js";
import { claimConversation, releaseConversation } from "./conversation-policy.js";

const GATED =
  "steps:\n  - id: build\n    uses: agent\n    with:\n      agent: worker\n      session: draft\n      prompt: task\n  - id: gate\n    needs: [build]\n    uses: approval\n";

test("records each step's actual session and continues it without replacing outputs or named sessions", async () => {
  const t = setup({ pipelineYaml: GATED });
  await t.dispatcher.idle();
  const d = t.pipeline.engineDeps;
  const conversation = agentConversation(d, t.questId, "build");
  const before = t.store.outputs.all(t.questId);
  const original = t.runtime.runAgent.bind(t.runtime);
  const sessions: (string | undefined)[] = [];
  t.runtime.runAgent = (req) => {
    sessions.push(req.sessionId);
    return original(req);
  };
  expect(conversation?.sessionId).toBe(`s-${t.questId}`);
  expect(agentConversation(d, t.questId, "missing")).toBeUndefined();
  expect(continuationProblem(d, t.questId)).toBeNull();
  expect((await continueAgent(d, t.questId, { stepId: "build", text: "why?", apply: false })).text).toBe("worker done");
  expect(sessions).toEqual([conversation?.sessionId]);
  expect(t.store.stepState.session(t.questId, "draft")).toBe(conversation?.sessionId);
  expect(t.store.quests.must(t.questId).session_id).toBeNull();
  expect(t.store.outputs.all(t.questId)).toEqual(before);
  expect(t.status()["gate"]).toBe("wait");
  expect(t.store.costs.ofQuest(t.questId)).toBeCloseTo(0.2);
});

test("refuses missing, exhausted and terminal continuations but permits discussion while blocked", async () => {
  const t = setup({ pipelineYaml: GATED });
  await t.dispatcher.idle();
  const d = t.pipeline.engineDeps;
  await expect(continueAgent(d, t.questId, { stepId: "missing", text: "why?", apply: false })).rejects.toThrow("no recorded");
  t.store.quests.patch(t.questId, { needs_human: 1, needs_human_reason: "blocked" });
  expect(continuationProblem(d, t.questId)).toBeNull();
  expect((await continueAgent(d, t.questId, { stepId: "build", text: "why?", apply: false })).text).toBe("worker done");
  expect(t.store.quests.must(t.questId).needs_human_reason).toBe("blocked");
  t.store.quests.patch(t.questId, { needs_human_reason: null });
  expect(continuationProblem(d, t.questId)).toBeNull();
  t.store.quests.patch(t.questId, { needs_human: 0, completed: 1 });
  expect(continuationProblem(d, t.questId)).toContain("terminal");
  t.store.quests.patch(t.questId, { completed: 0, terminated: 1 });
  await expect(continueAgent(d, t.questId, { stepId: "build", text: "why?", apply: false })).rejects.toThrow("stopped");
  t.store.quests.patch(t.questId, { terminated: 0, started_at: Date.now() - 86400000, wait_since: null });
  await expect(continueAgent(d, t.questId, { stepId: "build", text: "why?", apply: false })).rejects.toThrow("time");
});

test("never forks a busy session and releases claims on errors", async () => {
  const t = setup({ pipelineYaml: GATED });
  await t.dispatcher.idle();
  const d = t.pipeline.engineDeps;
  const session = agentConversation(d, t.questId, "build")?.sessionId;
  claimConversation(d, session);
  await expect(continueAgent(d, t.questId, { stepId: "build", text: "why?", apply: false })).rejects.toThrow("busy");
  releaseConversation(d, session);
  expect((await continueAgent(d, t.questId, { stepId: "build", text: "why?", apply: false })).text).toBe("worker done");
});

test("Apply requests the recorded schema and rejects missing structured values", async () => {
  const t = setup({ pipelineYaml: GATED, opts: { replies: { worker: ["initial", '{"text":"new"}', "questions"] } } });
  await t.dispatcher.idle();
  const d = t.pipeline.engineDeps;
  t.store.stepState.setMark(t.questId, "build", "agent.conversation", {
    agent: "worker",
    sessionId: `s-${t.questId}`,
    outputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  });
  expect((await continueAgent(d, t.questId, { stepId: "build", text: "apply", apply: true })).output).toEqual({ text: "new" });
  t.fake.needsInput.add("worker");
  await expect(continueAgent(d, t.questId, { stepId: "build", text: "apply", apply: true })).rejects.toThrow("structured outputs");
});

test("counts active discussion time but excludes waiting time and aborts at the quest deadline", async () => {
  const t = setup({ pipelineYaml: GATED, config: "limits:\n  maxMinutes: 1\n" });
  await t.dispatcher.idle();
  const now = Date.now();
  t.store.quests.patch(t.questId, { started_at: now - 3600000, wait_since: now - 3600000 + 59980 });
  expect(continuationProblem(t.pipeline.engineDeps, t.questId)).toBeNull();
  t.runtime.runAgent = () => new Promise(() => undefined);
  t.runtime.abort = () => Promise.reject(new Error("abort refused"));
  await expect(continueAgent(t.pipeline.engineDeps, t.questId, { stepId: "build", text: "why?", apply: false })).rejects.toThrow(
    "time limit",
  );
  expect(t.store.quests.must(t.questId).wait_since).not.toBeNull();
  expect(t.kinds()).toContain("runtime.abort");
});

test("existing interrupts cancel conversation turns, while pending turns prevent signals and reopening", async () => {
  const t = setup({ pipelineYaml: GATED });
  await t.dispatcher.idle();
  t.store.stepState.setMark(t.questId, "@quest", "chat.pending", 1);
  expect((await t.pipeline.signal(t.questId, { kind: "decide", choice: "approve" })).ok).toBe(false);
  expect(() => t.dispatcher.controls.gotoStep(t.questId, "build")).toThrow("conversation is pending");
  t.runtime.runAgent = () => new Promise(() => undefined);
  const work = t.pipeline.converse(t.questId, { stepId: "build", text: "why?", apply: false });
  await Bun.sleep(0);
  expect(t.pipeline.interrupt(t.questId, "interrupted by user")).toBe(1);
  await expect(work).rejects.toThrow("interrupted by user");
  expect(t.pipeline.guarded(t.questId)).toBe(false);
});

test("continuations respect global and agent semaphores and release partial acquisitions", async () => {
  const t = setup({ pipelineYaml: GATED });
  await t.dispatcher.idle();
  const d = t.pipeline.engineDeps;
  const request = { stepId: "build", text: "why?", apply: false };
  d.config.limits.semaphores.global = 1;
  t.store.semaphores.acquire({ key: "global", holder: "other", limit: 1, now: Date.now(), until: Date.now() + 10000 });
  await expect(continueAgent(d, t.questId, request)).rejects.toBeInstanceOf(ContinuationBusy);
  t.store.semaphores.releaseHolder("other");
  d.config.limits.semaphores.agent["worker"] = 1;
  t.store.semaphores.acquire({ key: "agent:worker", holder: "other", limit: 1, now: Date.now(), until: Date.now() + 10000 });
  await expect(continueAgent(d, t.questId, request)).rejects.toBeInstanceOf(ContinuationBusy);
  t.store.semaphores.releaseHolder("other");
  expect((await continueAgent(d, t.questId, request)).text).toBe("worker done");
});
