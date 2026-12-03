import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import { createEventStream, FULL_RUNTIME_CAPS } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { createOpenCodeRuntime } from "./runtime.js";
import { binding, fakeHost, req } from "./runtime-fixture.js";
import { ClaudeAccounts } from "../claude-accounts.js";
import { UsageMessageSchema } from "../models-catalog.js";
import { permissions, skillName } from "./policy.js";
import { recordSessionHost } from "./runtime-host-fixture.js";

interface LiveEvent {
  type: string;
  created: number;
  data: { sessionID: string; text: string };
}

test("maps a fake OpenCode session onto AgentEvent", async () => {
  const runtime = await createOpenCodeRuntime({ host: fakeHost() });
  expect(runtime.id).toBe("opencode");
  expect(runtime.capabilities).toEqual(FULL_RUNTIME_CAPS);
  const result = await collectAgentRun(runtime, req);
  expect(result).toMatchObject({ text: "hello from oc", sessionId: "ses-1", tokens: 5 });
  await runtime.abort("r1");
  await runtime.close();
});

test("accounts for catalog-priced usage without charging resumed totals twice", async () => {
  const host = fakeHost();
  const get = host.sessions.get;
  host.sessions.get = async (input) => ({ ...(await get(input)), cost: 0 });
  Object.assign(host, {
    message: {
      list: async () => ({
        data: [
          { type: "assistant", model: { providerID: "openai", id: "gpt-6.1-sol" }, content: [], finish: "error" },
          {
            type: "assistant",
            model: { providerID: "openai", id: "gpt-6.1-sol" },
            cost: 0,
            tokens: { input: 1000, output: 100, reasoning: 0, cache: { read: 1000, write: 0 } },
          },
        ],
        cursor: {},
      }),
    },
  });
  const runtime = await createOpenCodeRuntime({
    host,
    priceMessage: async (value) => (UsageMessageSchema.safeParse(value).success ? 0.0031 : undefined),
  });
  try {
    expect((await collectAgentRun(runtime, req)).costUsd).toBeCloseTo(0.0031);
    expect((await collectAgentRun(runtime, { ...req, runId: "r2", sessionId: "ses-1" })).costUsd).toBe(0);
  } finally {
    await runtime.close();
  }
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

test("does not mask the original session failure with unavailable token pricing", async () => {
  const host = fakeHost("failed");
  const get = host.sessions.get;
  host.sessions.get = async (input) => ({ ...(await get(input)), cost: 0 });
  Object.assign(host.sessions, {
    context: async () => [{ type: "assistant", content: [], error: { message: "provider usage limit reached" } }],
  });
  Object.assign(host, {
    message: {
      list: async () => {
        throw new Error("token pricing must not replace the provider failure");
      },
    },
  });
  const runtime = await createOpenCodeRuntime({ host });
  try {
    await expect(collectAgentRun(runtime, req)).rejects.toThrow("writer failed: provider usage limit reached");
  } finally {
    await runtime.close();
  }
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
  const host = fakeHost();
  Object.assign(host.event, {
    subscribe: () => {
      const stream = createEventStream<LiveEvent>();
      subscribers.push(stream);
      return stream;
    },
  });
  host.sessions.wait = () => waiting;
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

function recordingHost(calls: string[], extra?: Partial<Host>): Host {
  return recordSessionHost(fakeHost(), calls, extra).host;
}

test("creates a session with its current policy and metadata, then replaces them before prompting on reuse", async () => {
  const calls: string[] = [];
  const questId = "12345678-quest";
  const skill = { id: "s", description: "", body: "SKILL BODY", path: "/s" };
  const tool = { id: "t", description: "", command: "test-tool", args: [], env: {} };
  const mcp = { id: "m", description: "", command: "test-mcp", args: [], env: {}, headers: {} };
  const writer = { id: "writer", binding: { ...binding, system: "  be careful  ", skills: [skill], tools: [tool], mcps: [mcp] } };
  const { host, creates, updates, prompts, promptAgents } = recordSessionHost(fakeHost(), calls);
  const runtime = await createOpenCodeRuntime({ host });
  try {
    const created = await collectAgentRun(runtime, { ...req, questId, step: "draft", prompt: "task", binding: writer.binding });
    const reused = await collectAgentRun(runtime, {
      ...req,
      questId,
      runId: "r2",
      sessionId: created.sessionId,
      agent: "reviewer",
      step: "review",
    });
    expect(reused.sessionId).toBe(created.sessionId);
    expect(calls).toEqual(["create:arise-writer:*", "switchAgent:arise-reviewer", "update", "switchModel"]);
    expect(prompts).toEqual(["be careful\n\ntask", "hi"]);
    expect(promptAgents).toEqual(["writer", "reviewer"]);
    expect(creates[0]?.title).toBe("writer:12345678");
    expect(creates[0]?.metadata).toEqual({ questId, agent: "writer", step: "draft", skills: ["s"], tools: ["t"], mcps: ["m"] });
    expect(updates).toEqual([
      {
        sessionID: "ses-1",
        title: "quest:12345678",
        metadata: { questId, agent: "reviewer", step: "review", skills: [], tools: [], mcps: [] },
        permissions: permissions({ id: "reviewer", binding }),
      },
    ]);
    expect(creates[0]?.permissions).toEqual(permissions(writer));
    expect(creates[0]?.permissions).toContainEqual({ action: "skill", resource: skillName(skill), effect: "allow" });
    expect(updates[0]?.permissions).not.toContainEqual({ action: "skill", resource: skillName(skill), effect: "allow" });
  } finally {
    await runtime.close();
  }
});

async function promptRecorder(host = fakeHost()) {
  const prompts: string[] = [];
  const prompt = host.sessions.prompt;
  host.sessions.prompt = async (input) => {
    prompts.push(input.text);
    return prompt(input);
  };
  return { runtime: await createOpenCodeRuntime({ host }), prompts };
}

const systemRequest = { ...req, binding: { ...binding, system: "be careful" } };
const resumed = { ...systemRequest, runId: "r2", sessionId: "ses-1" };

test("reuses the trimmed system prompt across same-agent runs without changing the fingerprint on empty text", async () => {
  const { runtime, prompts } = await promptRecorder();
  try {
    await collectAgentRun(runtime, systemRequest);
    await collectAgentRun(runtime, { ...resumed, prompt: "same" });
    await collectAgentRun(runtime, { ...resumed, prompt: "padded", binding: { ...binding, system: "\n be careful \t" } });
    await collectAgentRun(runtime, { ...resumed, prompt: "empty", binding: { ...binding, system: " \t\n" } });
    await collectAgentRun(runtime, { ...resumed, prompt: "restored" });
    expect(prompts).toEqual(["be careful\n\nhi", "same", "padded", "empty", "restored"]);
  } finally {
    await runtime.close();
  }
});

test("resends identical system text when the agent changes and sends changed text once", async () => {
  const { runtime, prompts } = await promptRecorder();
  try {
    await collectAgentRun(runtime, systemRequest);
    const reviewer = { ...resumed, agent: "reviewer" };
    await collectAgentRun(runtime, { ...reviewer, prompt: "review" });
    const changed = { ...reviewer, binding: { ...binding, system: "check the details" } };
    await collectAgentRun(runtime, { ...changed, prompt: "next" });
    await collectAgentRun(runtime, { ...changed, prompt: "again" });
    await collectAgentRun(runtime, { ...resumed, prompt: "back" });
    expect(prompts).toEqual(["be careful\n\nhi", "be careful\n\nreview", "check the details\n\nnext", "again", "be careful\n\nback"]);
  } finally {
    await runtime.close();
  }
});

test("resends system text only on the first run after a fresh runtime resumes the same session", async () => {
  const first = await promptRecorder();
  try {
    await collectAgentRun(first.runtime, systemRequest);
    expect(first.prompts).toEqual(["be careful\n\nhi"]);
  } finally {
    await first.runtime.close();
  }
  const second = await promptRecorder();
  try {
    await collectAgentRun(second.runtime, resumed);
    await collectAgentRun(second.runtime, { ...resumed, runId: "r3", prompt: "follow-up task" });
    expect(second.prompts).toEqual(["be careful\n\nhi", "follow-up task"]);
  } finally {
    await second.runtime.close();
  }
});

test("tracks the last system prompt separately for each session", async () => {
  const { runtime, prompts } = await promptRecorder();
  try {
    await collectAgentRun(runtime, systemRequest);
    await collectAgentRun(runtime, { ...resumed, sessionId: "ses-2", prompt: "other session" });
    await collectAgentRun(runtime, { ...resumed, prompt: "original session" });
    expect(prompts).toEqual(["be careful\n\nhi", "be careful\n\nother session", "original session"]);
  } finally {
    await runtime.close();
  }
});

test("includes each run's own response schema even when reusing the system prompt", async () => {
  const { runtime, prompts } = await promptRecorder();
  const contract =
    "\n\nResponse contract: the final assistant answer must be exactly one JSON object matching this JSON Schema. Do not put progress, prose or Markdown fences in the final answer. Progress may be sent separately.\n";
  try {
    await Array.fromAsync(runtime.start({ ...systemRequest, outputSchema: { type: "object", required: ["first"] } }));
    await Array.fromAsync(runtime.start({ ...resumed, prompt: "next", outputSchema: { type: "object", required: ["second"] } }));
    expect(prompts).toEqual([
      `be careful\n\nhi${contract}{"type":"object","required":["first"]}`,
      `next${contract}{"type":"object","required":["second"]}`,
    ]);
  } finally {
    await runtime.close();
  }
});

test("retries rejected system text but remembers it after acceptance even if waiting fails", async () => {
  const host = fakeHost();
  const submit = host.sessions.prompt;
  let reject = true;
  let failWait = false;
  host.sessions.prompt = async (input) => {
    if (reject) throw new Error("submission rejected");
    return submit(input);
  };
  host.sessions.wait = async () => {
    if (failWait) throw new Error("wait failed");
  };
  const { runtime, prompts } = await promptRecorder(host);
  try {
    await expect(collectAgentRun(runtime, resumed)).rejects.toThrow("submission rejected");
    reject = false;
    failWait = true;
    await expect(collectAgentRun(runtime, { ...resumed, prompt: "retry" })).rejects.toThrow("wait failed");
    failWait = false;
    await collectAgentRun(runtime, { ...resumed, prompt: "after failure" });
    expect(prompts).toEqual(["be careful\n\nhi", "be careful\n\nretry", "after failure"]);
  } finally {
    await runtime.close();
  }
});

test("separates model variants when creating and resuming sessions", async () => {
  const { host, updates } = recordSessionHost(fakeHost(), []);
  const models: unknown[] = [];
  const create = host.sessions.create;
  host.sessions.create = async (input) => {
    models.push(input?.model);
    return create(input);
  };
  host.sessions.switchModel = async (input) => {
    models.push(input.model);
  };
  const runtime = await createOpenCodeRuntime({ host });
  try {
    await collectAgentRun(runtime, { ...req, model: "test/fake#medium" });
    await collectAgentRun(runtime, { ...req, model: "test/fake#high", sessionId: "ses-1" });
    await collectAgentRun(runtime, { ...req, sessionId: "ses-1" });
    expect(models).toEqual([
      { providerID: "test", id: "fake", variant: "medium" },
      { providerID: "test", id: "fake", variant: "high" },
      { providerID: "test", id: "fake" },
    ]);
    expect(updates.map(({ title, metadata }) => [title, metadata?.["agent"], metadata?.["step"]])).toEqual([
      ["quest:q", "writer", null],
      ["quest:q", "writer", null],
    ]);
  } finally {
    await runtime.close();
  }
});

test("native requests enter an account-scoped context and resumed sessions retain the original account", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-native-runtime-"));
  try {
    const calls: string[] = [];
    const accounts = new ClaudeAccounts(root);
    accounts.bind("original", join(accounts.root, crypto.randomUUID(), "claude"));
    accounts.pin("ses-1", "original");
    const host = recordingHost(calls, {
      nativeAccounts: accounts,
      prepareProvider: async () => {
        calls.push("select");
        return "new";
      },
      withProvider: async (provider, credential, run) => {
        calls.push(`${provider}:${credential}`);
        return run();
      },
    });
    const runtime = await createOpenCodeRuntime({ host });
    await collectAgentRun(runtime, { ...req, model: "claude-agent/same-model", sessionId: "ses-1" });
    expect(calls).toContain("claude-agent:original");
    expect(calls).not.toContain("select");
    calls.length = 0;
    await collectAgentRun(runtime, { ...req, model: "claude-agent/same-model", sessionId: "legacy-shared" });
    expect(calls).toContain("claude-agent:undefined");
    expect(calls).not.toContain("select");
    calls.length = 0;
    await collectAgentRun(runtime, { ...req, model: "claude-agent/same-model" });
    expect(calls).toContain("select");
    expect(calls).toContain("claude-agent:new");
    calls.length = 0;
    expect(await runtime.complete("claude-agent/same-model", "fake completion")).toBe("hello from oc");
    expect(calls).toContain("claude-agent:new");
    await runtime.close();
  } finally {
    rmSync(root, { recursive: true });
  }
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

test("retains the isolated completion location across reloads and subsequent runs", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-completion-home-"));
  const directory = join(home, "runtime", "opencode", "completions");
  const locations: string[] = [];
  const host = fakeHost();
  const create = host.sessions.create;
  host.sessions.create = async (input) => {
    if (input?.location?.directory) locations.push(input.location.directory);
    return create(input);
  };
  host.apply = async () => {
    expect(existsSync(directory)).toBe(true);
  };
  const runtime = await createOpenCodeRuntime({ host, home });
  try {
    await runtime.complete("test/fake", "first");
    expect(locations[0]).toBe(directory);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    await host.apply();
    await collectAgentRun(runtime, req);
    await runtime.complete("test/fake", "second");
    expect(locations.filter((location) => location === directory)).toHaveLength(2);
    await runtime.close();
    expect(existsSync(directory)).toBe(true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("checks the active provider before starting runs and helper completions", async () => {
  const prepared: string[] = [];
  const host = fakeHost();
  host.prepareProvider = async (provider) => {
    prepared.push(provider);
    return "profile-a";
  };
  const runtime = await createOpenCodeRuntime({ host });
  await collectAgentRun(runtime, req);
  await runtime.complete("other/model", "hello");
  expect(prepared).toEqual(["test", "other"]);
  await runtime.close();
});
