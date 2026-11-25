import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import { createEventStream, FULL_RUNTIME_CAPS, type AgentStartRequest } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { createOpenCodeRuntime } from "./runtime.js";

interface LiveEvent {
  type: string;
  created: number;
  data: { sessionID: string; text: string };
}

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

function fakeHost(outcome = "success"): Host {
  const empty = { async *[Symbol.asyncIterator]() {} };
  return {
    event: { subscribe: () => empty },
    sessions: {
      create: async () => ({ id: "ses-1" }),
      switchModel: async () => undefined,
      prompt: async () => undefined,
      wait: async () => undefined,
      get: async () => ({ tokens: { input: 2, output: 3, reasoning: 0 }, cost: 0.5, outcome }),
      context: async () => [{ type: "assistant", content: [{ type: "text", text: "hello from oc" }] }],
      list: async () => ({ data: [] }),
      interrupt: async () => undefined,
    },
    mcp: { add: async () => undefined },
    close: async () => undefined,
  } as unknown as Host;
}

const req: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "writer",
  model: "test/fake",
  prompt: "hi",
  binding,
};

test("maps a fake OpenCode session onto AgentEvent", async () => {
  const runtime = await createOpenCodeRuntime({ host: fakeHost() });
  expect(runtime.id).toBe("opencode");
  expect(runtime.capabilities).toEqual(FULL_RUNTIME_CAPS);
  const result = await collectAgentRun(runtime, req);
  expect(result).toMatchObject({ text: "hello from oc", sessionId: "ses-1", tokens: 5 });
  await runtime.abort("r1");
  await runtime.close();
});

test("warns once per file about OpenCode guidance above the worktree and still runs", async () => {
  const base = mkdtempSync(join(tmpdir(), "arise-runtime-above-"));
  const worktree = join(base, "worktrees", "q1");
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(worktree, ".git"), "gitdir: elsewhere");
  writeFileSync(join(base, "AGENTS.md"), "above");
  const warnings: string[] = [];
  const runtime = await createOpenCodeRuntime({ host: fakeHost(), warn: (message) => warnings.push(message) });
  const request = { ...req, directory: worktree };
  expect(await collectAgentRun(runtime, request)).toMatchObject({ text: "hello from oc" });
  await collectAgentRun(runtime, request);
  await runtime.close();
  rmSync(base, { recursive: true, force: true });
  expect(warnings.filter((message) => message.includes(join(base, "AGENTS.md")))).toHaveLength(1);
});

test("failed OpenCode sessions become error events", async () => {
  const runtime = await createOpenCodeRuntime({ host: fakeHost("failed") });
  await expect(collectAgentRun(runtime, req)).rejects.toThrow("writer failed");
  await runtime.close();
});

test("yields live events before the run finishes", async () => {
  const subscribers: ReturnType<typeof createEventStream<LiveEvent>>[] = [];
  const live = {
    emit: (event: LiveEvent) => subscribers.forEach((stream) => stream.emit(event)),
    close: () => subscribers.forEach((stream) => stream.close()),
  };
  let release: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const host = {
    ...fakeHost(),
    event: {
      subscribe: () => {
        const stream = createEventStream<LiveEvent>();
        subscribers.push(stream);
        return stream;
      },
    },
    sessions: {
      ...fakeHost().sessions,
      wait: () => waiting,
    },
  } as unknown as Host;
  const runtime = await createOpenCodeRuntime({ host });
  let sessionReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    sessionReady = resolve;
  });
  const iter = runtime.start({ ...req, onSession: sessionReady })[Symbol.asyncIterator]();
  await ready;
  live.emit({ type: "session.text.ended", created: 1, data: { sessionID: "ses-1", text: "live" } });
  live.close();
  const first = await iter.next();
  expect(first.value).toEqual({ type: "text", text: "live" });
  release();
  await runtime.close();
});

function recordingHost(calls: string[], extra: Partial<Host> = {}): Host {
  const base = fakeHost();
  return {
    ...base,
    sessions: {
      ...base.sessions,
      create: async (input: { agent: string; permissions: { action: string }[] }) => {
        calls.push(`create:${input.agent}:${input.permissions[0]?.action}`);
        return { id: "ses-1" };
      },
      switchAgent: async (input: { agent: string }) => void calls.push(`switchAgent:${input.agent}`),
      update: async (input: { permissions: { action: string }[] }) => void calls.push(`update:${input.permissions.length > 0}`),
      switchModel: async () => void calls.push("switchModel"),
    },
    ...extra,
  } as unknown as Host;
}

test("creates sessions on the arise agent with its permissions and sends only the explicit system prompt", async () => {
  const calls: string[] = [];
  const prompts: string[] = [];
  const host = recordingHost(calls, {});
  host.sessions.prompt = (async (input: { text: string }) => void prompts.push(input.text)) as unknown as Host["sessions"]["prompt"];
  const runtime = await createOpenCodeRuntime({ host });
  await collectAgentRun(runtime, {
    ...req,
    prompt: "task",
    binding: { ...binding, system: "  be careful  ", skills: [{ id: "s", description: "", body: "SKILL BODY", path: "/s" }] },
  });
  expect(calls).toEqual(["create:arise-writer:*"]);
  expect(prompts).toEqual(["be careful\n\ntask"]);
  await runtime.close();
});

test("switches agent and permissions when a session is reused by another agent", async () => {
  const calls: string[] = [];
  const runtime = await createOpenCodeRuntime({ host: recordingHost(calls) });
  await collectAgentRun(runtime, { ...req, sessionId: "ses-1", agent: "reviewer" });
  expect(calls).toEqual(["switchAgent:arise-reviewer", "update:true", "switchModel"]);
  await runtime.close();
});

test("passes declared web tools and drains runs before reloading configuration", async () => {
  const calls: string[] = [];
  const profiles: string[] = [];
  const host = recordingHost(calls, {
    needsReload: (profile) => {
      profiles.push(JSON.stringify(profile.tools));
      return profiles.length === 1;
    },
    apply: async () => void calls.push("apply"),
  });
  const runtime = await createOpenCodeRuntime({ host });
  await collectAgentRun(runtime, { ...req, runtimeOptions: { tools: { webfetch: true, lint: false, bad: "x" } } });
  expect(profiles[0]).toBe('{"webfetch":true,"lint":false}');
  expect(calls).toEqual(["apply", "create:arise-writer:*"]);
  await runtime.close();
});

test("applies the generated configuration when the registries change and warns when that fails", async () => {
  const warnings: string[] = [];
  const applied: string[] = [];
  let fail = false;
  const host = recordingHost([], {
    configure: (profiles) => profiles.length > 0,
    apply: async () => {
      applied.push("apply");
      if (fail) throw new Error("boom");
    },
  });
  const runtime = await createOpenCodeRuntime({ host, warn: (message) => warnings.push(message) });
  runtime.configure([]);
  runtime.configure([{ id: "a", model: "test/m", binding }]);
  await Bun.sleep(10);
  fail = true;
  runtime.configure([{ id: "b", model: "test/m", binding }]);
  await Bun.sleep(10);
  expect(applied).toEqual(["apply", "apply"]);
  expect(warnings).toEqual(["OpenCode configuration reload failed: boom"]);
  await runtime.close();
});

test("completes prompts on the locked agent", async () => {
  const calls: string[] = [];
  const runtime = await createOpenCodeRuntime({ host: recordingHost(calls) });
  expect(await runtime.complete("test/fake", "hello")).toBe("hello from oc");
  expect(calls).toEqual(["create:arise-complete:*"]);
  await runtime.close();
});
