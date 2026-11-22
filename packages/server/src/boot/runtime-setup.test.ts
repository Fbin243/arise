import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentEvent, type AgentRuntime } from "@arise/sdk/ports";
import { RuntimeRegistry } from "@arise/core";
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
