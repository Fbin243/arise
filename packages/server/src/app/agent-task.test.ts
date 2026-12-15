import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentStartRequest } from "@arise/sdk/ports";
import { agentCap, type ThenRun } from "./then-caps.js";
import { runAgentTask } from "./agent-task.js";
import { setup } from "./test-support.js";

const schema = { type: "object", properties: { approved: { type: "boolean" } }, required: ["approved"], additionalProperties: false };

test("automation agent calls forward schema and bindings and return validated output", async () => {
  const t = setup({}, undefined, { "tools/probe.yaml": "command: probe\n", "mcps/catalog.yaml": "url: https://example.test/mcp\n" });
  const runtime = t.engine.agentRuntimes().must("opencode");
  const seen: AgentStartRequest[] = [];
  runtime.start = async function* (request) {
    seen.push(request);
    yield { type: "text", text: "I am checking." };
    yield { type: "result", runId: request.runId, sessionId: "s", status: "completed", text: '{"approved":false}' };
    yield { type: "done", runId: request.runId };
  };
  const run: ThenRun = {
    engine: t.engine,
    actions: t.engine.config.baseActions,
    uses: "agent",
    options: {},
    source: "cron:test",
    repo: undefined,
    vars: {},
    deliver: [],
    area: "cron",
    title: "test",
  };
  try {
    const result = await agentCap(run, {}).run({
      agent: "worker",
      prompt: "review",
      outputSchema: schema,
      tools: ["probe"],
      mcps: ["catalog"],
    });
    expect(result).toEqual({ text: '{"approved":false}', output: { approved: false } });
    expect(seen[0]?.runtimeOptions).toEqual({ tools: {} });
    expect(seen[0]?.outputSchema).toEqual(schema);
    expect(seen[0]?.binding.tools.map((tool) => tool.id)).toEqual(["probe"]);
    expect(seen[0]?.binding.mcps.map((mcp) => mcp.id)).toEqual(["catalog"]);
    await agentCap(run, {}).run({ agent: "worker", prompt: "review", outputSchema: schema });
    expect(seen[0]?.runId).not.toBe(seen[1]?.runId);
  } finally {
    t.engine.close();
  }
});

test("automation forwards runtime options from the agent in the applicable registry", async () => {
  const t = setup({}, undefined, {
    "agents/worker.yaml": "model: test/work\nruntimeOptions: { opencode: { tools: { webfetch: true }, maxQuestions: 4 } }\n",
  });
  const seen: AgentStartRequest[] = [];
  const runtime = t.engine.agentRuntimes().must("opencode");
  const start = runtime.start.bind(runtime);
  runtime.start = (request) => {
    seen.push(request);
    return start(request);
  };
  try {
    const agents = join(t.repo, ".arise", "agents");
    mkdirSync(agents, { recursive: true });
    writeFileSync(
      join(agents, "worker.yaml"),
      "model: test/project\nruntimeOptions: { opencode: { tools: { webfetch: false }, maxQuestions: 0 }, other: { maxQuestions: 9 } }\n",
    );
    const repo = t.engine.config.registerRepo(t.repo);
    const task = { id: "cron:test", bot: "worker", prompt: "review", skills: [], model: undefined, workdir: undefined };
    await runAgentTask(t.engine, { ...task, repo: undefined });
    await runAgentTask(t.engine, { ...task, repo, model: "test/override" });
    expect(seen.map(({ model, runtimeOptions }) => ({ model, runtimeOptions }))).toEqual([
      { model: "test/work", runtimeOptions: { tools: { webfetch: true }, maxQuestions: 4 } },
      { model: "test/override", runtimeOptions: { tools: { webfetch: false }, maxQuestions: 0 } },
    ]);
  } finally {
    t.engine.close();
  }
});

test("automation rejects interactive, unsupported conversation and malformed results without fabricating decisions", async () => {
  const t = setup();
  const task = { id: "cron:test", bot: "worker", prompt: "review", skills: [], model: undefined, workdir: undefined, repo: undefined };
  let starts = 0;
  const runtime = t.engine.agentRuntimes().must("opencode");
  runtime.start = async function* (request) {
    starts++;
    yield { type: "result", runId: request.runId, sessionId: "s", status: "needs_input", text: "Question" };
    yield { type: "done", runId: request.runId };
  };
  try {
    for (const request of [
      { agent: "worker", prompt: "", session: "named" },
      { agent: "worker", prompt: "", checkpoint: "saved" },
    ]) {
      await expect(runAgentTask(t.engine, { ...task, request })).rejects.toThrow("quest-bound");
    }
    expect(starts).toBe(0);
    await expect(runAgentTask(t.engine, { ...task, request: { agent: "worker", prompt: "", outputSchema: schema } })).rejects.toThrow(
      "needs input",
    );
    runtime.start = async function* (request) {
      yield { type: "result", runId: request.runId, sessionId: "s", status: "completed", text: 'prefix {"approved":true}' };
      yield { type: "done", runId: request.runId };
    };
    await expect(runAgentTask(t.engine, { ...task, request: { agent: "worker", prompt: "", outputSchema: schema } })).rejects.toThrow(
      "structured",
    );
  } finally {
    t.engine.close();
  }
});
