import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentEvent, type AgentRuntime } from "@arise/sdk/ports";
import { RuntimeRegistry, collectAgentRun } from "@arise/core";
import { createRuntimeRegistry, registerDeclaredRuntimes } from "./runtime-setup.js";
import type { Registries } from "@arise/core";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

test("registers opencode and llm builtins", () => {
  const opencode: AgentRuntime = {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
  const registry = createRuntimeRegistry(opencode);
  expect(
    registry
      .list()
      .map((r) => r.id)
      .sort(),
  ).toEqual(["llm", "opencode"]);
});

test("llm runtime reports an unconfigured provider instead of hanging", async () => {
  const opencode: AgentRuntime = {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
  const registry = createRuntimeRegistry(opencode, { providers: () => ({}), env: () => undefined });
  const events: AgentEvent[] = [];
  for await (const event of registry.must("llm").start({
    runId: "r",
    questId: "q",
    directory: "/",
    agent: "a",
    model: "openai/gpt-4o",
    prompt: "hi",
    binding,
  })) {
    events.push(event);
  }
  expect(events.some((event) => event.type === "error" && event.message.includes("not configured"))).toBe(true);
  expect(events.at(-1)).toEqual({ type: "done", runId: "r" });
});

test("skips unknown empty runtimes maps", () => {
  const registry = new RuntimeRegistry();
  const runtimes = new Map();
  registerDeclaredRuntimes(registry, { runtimes } as unknown as Registries, () => undefined);
  expect(registry.list()).toEqual([]);
});

test("registers a newly declared acp runtime", () => {
  const registry = new RuntimeRegistry();
  const runtimes = new Map([
    [
      "echo",
      {
        id: "echo",
        source: "user" as const,
        path: "runtimes/echo.yaml",
        enabled: true,
        value: {
          id: "echo",
          protocol: "acp" as const,
          command: "echo-agent",
          args: ["--acp"],
          env: [],
          capabilities: FULL_RUNTIME_CAPS,
          enabled: true,
        },
      },
    ],
  ]);
  registerDeclaredRuntimes(registry, { runtimes } as unknown as Registries, () => undefined);
  expect(registry.must("echo").id).toBe("echo");
  expect(registry.must("echo").capabilities).toEqual(FULL_RUNTIME_CAPS);
});

test("does not replace a builtin id", async () => {
  const builtin: AgentRuntime = {
    id: "echo",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
  const registry = new RuntimeRegistry().register(builtin);
  const runtimes = new Map([
    [
      "echo",
      {
        id: "echo",
        source: "user" as const,
        path: "runtimes/echo.yaml",
        enabled: true,
        value: {
          id: "echo",
          protocol: "acp" as const,
          command: "false",
          args: [],
          env: [],
          capabilities: FULL_RUNTIME_CAPS,
          enabled: true,
        },
      },
    ],
  ]);
  registerDeclaredRuntimes(registry, { runtimes } as unknown as Registries, () => undefined);
  expect(registry.must("echo")).toBe(builtin);
});

test("llm runtime prices runs from the provider pricing and warns when it is missing", async () => {
  const opencode: AgentRuntime = {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
  const warnings: string[] = [];
  const frame = (payload: Record<string, unknown>): string =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", ...payload })}\n\n`;
  const body =
    frame({ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: null }] }) +
    frame({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) +
    frame({ choices: [], usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, total_tokens: 2_000_000 } }) +
    "data: [DONE]\n\n";
  const server = Bun.serve({ port: 0, fetch: () => new Response(body, { headers: { "content-type": "text/event-stream" } }) });
  try {
    const baseURL = `http://127.0.0.1:${server.port}/v1`;
    const registry = createRuntimeRegistry(opencode, {
      providers: () => ({ priced: { baseURL, pricing: { input: 2, output: 8 } }, free: { baseURL } }),
      env: () => undefined,
      warn: (message) => warnings.push(message),
    });
    const run = (model: string): Promise<{ costUsd: number }> =>
      collectAgentRun(registry.must("llm"), { runId: "r", questId: "q", directory: "/", agent: "a", model, prompt: "hi", binding });
    expect((await run("priced/m")).costUsd).toBeCloseTo(10, 10);
    expect(warnings).toEqual([]);
    expect((await run("free/m")).costUsd).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("llm.providers.free.pricing");
  } finally {
    await server.stop(true);
  }
});
