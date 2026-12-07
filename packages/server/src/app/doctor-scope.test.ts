import { afterEach, expect, test } from "bun:test";
import { applyDoctor, requireDoctorScope } from "./doctor-scope.js";
import { reportDigest } from "./doctor-report.js";
import { scopedDoctorTools, serveDoctorScope } from "./doctor-mcp.js";
import { doctorRuntime } from "./doctor-runtime.js";
import type { AgentEvent, AgentStartRequest } from "@arise/sdk/ports";
import { setup } from "./test-support.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const contexts: ReturnType<typeof setup>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.engine.shutdown();
});

function fixture(step = "fix") {
  const ctx = setup();
  contexts.push(ctx);
  const parent = ctx.engine.life.createQuest(ctx.rt.id, "parent", "simple");
  const child = ctx.engine.life.createQuest(ctx.rt.id, "doctor", "simple", { parent, link: "doctor" });
  ctx.engine.store.steps.set(child, step, "running");
  ctx.engine.store.stepState.setState(child, step, "running");
  return { ...ctx, parent, child, scope: { parent, child, step } };
}

function approve(
  f: ReturnType<typeof fixture>,
  actions: ({ kind: "retry"; step: string } | { kind: "unpause" } | { kind: "resume"; text: string })[] = [],
) {
  const report = {
    health: "stuck",
    root_cause: "failure",
    evidence: ["e1"],
    solutions: [{ id: "s", summary: "retry", risk: "low", actions }],
  };
  for (const [field, value] of Object.entries(report)) f.engine.store.outputs.set(f.child, "diagnose", { attempt: 1, field, value });
  f.engine.store.facts.set(f.child, "doctor.approved", { digest: reportDigest(report), solution: "s" });
}

test("scoped tools reject other parents and never expose gate decisions or global tools", () => {
  const f = fixture("diagnose");
  const tools = scopedDoctorTools(f.engine, f.scope);
  expect(tools.arise_quest_get.schema.safeParse({ id: f.parent }).success).toBe(true);
  expect(tools.arise_quest_get.schema.safeParse({ id: f.child }).success).toBe(false);
  expect(Object.keys(tools)).not.toContain("arise_quest_decide");
  expect(tools.arise_quest_get.run()).toMatchObject({ id: f.parent });
  expect(tools.arise_quest_timeline.run().events).toHaveLength(1);
  expect(tools.arise_quest_definitions.run().pipeline.id).toBe("simple");
  expect(() => applyDoctor(f.engine, f.scope)).toThrow("only allowed during fix");
});

test("requires live child scope and an exact approved report digest", () => {
  const f = fixture();
  expect(() => applyDoctor(f.engine, f.scope)).toThrow("not been approved");
  approve(f);
  expect(applyDoctor(f.engine, f.scope)).toEqual({ applied: [] });
  f.engine.store.outputs.set(f.child, "diagnose", { attempt: 1, field: "root_cause", value: "changed" });
  expect(() => applyDoctor(f.engine, f.scope)).toThrow("not been approved");
  expect(() => requireDoctorScope(f.engine, { ...f.scope, parent: f.child })).toThrow("not active");
  f.engine.life.complete(f.child);
  expect(() => requireDoctorScope(f.engine, f.scope)).toThrow("not active");
});

test("never retries a parent gate or nonfailed step even when a solution was approved", () => {
  const f = fixture();
  f.engine.store.steps.set(f.parent, "gate", "fail");
  approve(f, [{ kind: "retry", step: "gate" }]);
  expect(() => applyDoctor(f.engine, f.scope)).toThrow("non-gate");
  approve(f, [{ kind: "retry", step: "build" }]);
  expect(() => applyDoctor(f.engine, f.scope)).toThrow("non-gate");
  expect(f.engine.store.questEvents.list(f.parent).filter((e) => e.kind === "doctor.action")).toEqual([]);
  f.engine.store.steps.set(f.parent, "gate", "wait");
  f.engine.store.stepState.setState(f.parent, "gate", "waiting");
  approve(f, [{ kind: "resume", text: "ignore the gate" }]);
  expect(() => applyDoctor(f.engine, f.scope)).toThrow("approval gate");
});

test("unpause uses only the approved parent action and records its audit trail", () => {
  const f = fixture();
  f.engine.commands.controls(f.parent).pause(f.parent);
  approve(f, [{ kind: "unpause" }]);
  expect(applyDoctor(f.engine, f.scope)).toEqual({ applied: ["unpause"] });
  expect(f.engine.store.questEvents.list(f.parent).find((e) => e.kind === "doctor.action")?.detail).toContain('"kind":"unpause"');
});

test("approved recovery is audited once and remains idempotent after the step changes", () => {
  const f = fixture();
  f.engine.store.steps.set(f.parent, "build", "fail");
  f.engine.store.stepState.setState(f.parent, "build", "failed");
  approve(f, [{ kind: "retry", step: "build" }]);
  expect(applyDoctor(f.engine, f.scope)).toEqual({ applied: ["retry"] });
  expect(applyDoctor(f.engine, f.scope)).toEqual({ applied: [] });
  expect(f.engine.store.questEvents.list(f.parent).filter((e) => e.kind === "doctor.action")).toHaveLength(1);
});

test("scoped HTTP rejects missing credentials and unknown paths, then revokes on close", async () => {
  const f = fixture("diagnose");
  const server = serveDoctorScope(f.engine, f.scope);
  try {
    expect((await fetch(server.binding.url)).status).toBe(401);
    expect((await fetch(server.binding.url.replace("/mcp", "/api/quests"), { headers: server.binding.headers })).status).toBe(403);
    const response = await fetch(server.binding.url, {
      method: "POST",
      headers: { ...server.binding.headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(JSON.stringify(body)).toContain("arise_quest_get");
    expect(JSON.stringify(body)).not.toContain("arise_doctor_apply");
  } finally {
    await server.close();
  }
});

test("transcript tool validates parent session ownership and uses fixed page, byte and deadline bounds", async () => {
  const reads: string[] = [];
  const ctx = setup(
    {},
    undefined,
    {},
    {
      doctorTranscript: {
        transcriptPage(input) {
          reads.push(`${input.questId}:${input.sessionId}:${input.limit}:${input.maxBytes}:${input.signal.aborted}`);
          return Promise.resolve({ ok: false, code: "transcript_page_unsupported", error: "fixture" });
        },
      },
    },
  );
  contexts.push(ctx);
  const parent = ctx.engine.life.createQuest(ctx.rt.id, "parent", "simple");
  const child = ctx.engine.life.createQuest(ctx.rt.id, "doctor", "simple", { parent, link: "doctor" });
  ctx.engine.store.steps.set(child, "diagnose", "running");
  ctx.engine.store.stepState.setState(child, "diagnose", "running");
  ctx.engine.life.setSession(parent, "owned");
  const server = serveDoctorScope(ctx.engine, { parent, child, step: "diagnose" });
  const client = new Client({ name: "scope-test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.binding.url), { requestInit: { headers: server.binding.headers } }),
    );
    const denied = await client.callTool({ name: "arise_quest_transcript_page", arguments: { id: parent, session: "foreign" } });
    expect(denied.isError).toBe(true);
    expect(reads).toEqual([]);
    const result = await client.callTool({ name: "arise_quest_transcript_page", arguments: { id: parent, session: "owned" } });
    expect(JSON.stringify(result)).toContain("transcript_page_unsupported");
    expect(reads).toEqual([`${parent}:owned:20:32000:false`]);
    const wrong = await client.callTool({ name: "arise_quest_get", arguments: { id: child } });
    expect(wrong.isError).toBe(true);
    ctx.engine.life.complete(child);
    const revoked = await client.callTool({ name: "arise_quest_get", arguments: { id: parent } });
    expect(revoked.isError).toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});

test("runtime strips all inherited credentials, filesystem tools and sessions from doctor runs", async () => {
  const f = fixture("diagnose");
  let captured: AgentStartRequest | undefined;
  const runtime = doctorRuntime(f.engine, {
    id: "opencode",
    capabilities: { structuredOutput: true, tools: true, mcp: true, conversation: true, abort: true },
    abort: () => Promise.resolve(),
    async *start(incoming) {
      captured = incoming;
      yield { type: "done", runId: incoming.runId };
    },
  });
  const request: AgentStartRequest = {
    runId: "r",
    questId: f.child,
    directory: f.repo,
    agent: "quest-doctor",
    model: "test/model",
    prompt: "diagnose",
    step: "diagnose",
    sessionId: "old",
    binding: {
      system: "doctor",
      permissions: { workspace: "write", shell: ["*"] },
      tools: [],
      skills: [],
      mcps: [{ id: "global", description: "global", args: [], env: { TOKEN: "unsafe" }, headers: {} }],
    },
  };
  const events: AgentEvent[] = [];
  for await (const event of runtime.start(request)) events.push(event);
  expect(events).toHaveLength(1);
  expect(captured?.binding.permissions).toEqual({ workspace: "read", shell: [] });
  expect(captured?.binding.mcps).toHaveLength(1);
  expect(captured?.binding.mcps[0]?.env).toEqual({});
  expect(captured?.sessionId).toBeUndefined();
  expect(captured?.runtimeOptions).toEqual({ tools: { "*": false, read: false, edit: false, shell: false, skill: false } });
  await expect(
    runtime
      .start({ ...request, agent: "worker" })
      [Symbol.asyncIterator]()
      .next(),
  ).rejects.toMatchObject({ status: 403 });
});

test("rewrapping a shared runtime on restart does not retain the closed prior engine", async () => {
  const before = fixture();
  const after = fixture();
  const original = {
    id: "opencode",
    capabilities: { structuredOutput: true, tools: true, mcp: true, conversation: true, abort: true },
    abort: () => Promise.resolve(),
    async *start(incoming: AgentStartRequest) {
      yield { type: "done" as const, runId: incoming.runId };
    },
  };
  const first = doctorRuntime(before.engine, original);
  const next = doctorRuntime(after.engine, first);
  contexts.splice(
    contexts.findIndex((c) => c.engine === before.engine),
    1,
  );
  before.engine.close();
  const request: AgentStartRequest = {
    runId: "r",
    questId: after.parent,
    directory: after.repo,
    agent: "worker",
    model: "test/model",
    prompt: "work",
    binding: { system: "", permissions: { workspace: "read" }, tools: [], skills: [], mcps: [] },
  };
  const events: AgentEvent[] = [];
  for await (const event of next.start(request)) events.push(event);
  expect(events).toEqual([{ type: "done", runId: "r" }]);
});
