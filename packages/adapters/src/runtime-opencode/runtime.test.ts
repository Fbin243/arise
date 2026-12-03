import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import { createEventStream, FULL_RUNTIME_CAPS, type AgentStartRequest } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { createOpenCodeRuntime } from "./runtime.js";
import { ClaudeAccounts } from "../claude-accounts.js";
import { UsageMessageSchema } from "../models-catalog.js";
import { permissions, skillName } from "./policy.js";
import { recordSessionHost } from "./runtime-host-fixture.js";

interface LiveEvent {
  type: string;
  created: number;
  data: { sessionID: string; text: string };
}

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

function fakeHost(outcome: string | (() => string) = "succeeded"): Host {
  const empty = { async *[Symbol.asyncIterator]() {} };
  return {
    event: { subscribe: () => empty },
    sessions: {
      create: async () => ({ id: "ses-1" }),
      switchModel: async () => undefined,
      prompt: async () => ({ id: "prompt-current" }),
      wait: async () => undefined,
      get: async () => ({
        tokens: { input: 2, output: 3, reasoning: 0 },
        cost: 0.5,
        outcome: typeof outcome === "string" ? outcome : outcome(),
      }),
      context: async () => [
        { id: "prompt-current", type: "user", content: [] },
        {
          id: "answer-current",
          type: "assistant",
          finish: "stop",
          time: { created: 1, completed: 2 },
          content: [{ type: "text", text: "hello from oc" }],
        },
      ],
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

test("accounts for catalog-priced usage without charging resumed totals twice", async () => {
  const host = fakeHost();
  Object.assign(host.sessions, { switchAgent: async () => undefined, update: async () => undefined });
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

type RemoteEvent = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;

interface QuotaScenario {
  events: number;
  failed: number;
  switchTo: (report: number) => string | undefined;
  model?: string;
  error?: { type: string; message: string; status?: number; response?: { body: string } };
}

async function quotaRun(scenario: QuotaScenario) {
  const subscribers: ReturnType<typeof createEventStream<RemoteEvent>>[] = [];
  const reports: string[] = [];
  const prompts: string[] = [];
  let signal = Promise.withResolvers<void>();
  let round = 0;
  const host = fakeHost(() => (round <= scenario.failed ? "failed" : "succeeded"));
  host.event.subscribe = (() => {
    const stream = createEventStream<RemoteEvent>();
    subscribers.push(stream);
    return stream;
  }) as Host["event"]["subscribe"];
  host.prepareProvider = async () => "profile-a";
  host.reportProviderQuota = async (provider, error, expected) => {
    reports.push(`${provider}:${expected}:${error.status}`);
    const next = scenario.switchTo(reports.length);
    signal.resolve();
    return next;
  };
  const prompt = host.sessions.prompt;
  host.sessions.prompt = async (input) => {
    prompts.push(input.text);
    return prompt(input);
  };
  host.sessions.wait = async () => {
    round += 1;
    if (round > scenario.events) return;
    signal = Promise.withResolvers<void>();
    const base = { created: 1, durable: { aggregateID: "ses-1", seq: 1, version: 1 as const } };
    const data = {
      sessionID: "ses-1",
      assistantMessageID: `msg-${round}`,
      error: scenario.error ?? { type: "provider", message: "usage_limit_reached", status: 429 },
    };
    for (const subscriber of subscribers) {
      subscriber.emit({ ...base, id: `retry-${round}`, type: "session.retry.scheduled", data: { ...data, attempt: 1, at: 1 } });
      subscriber.emit({ ...base, id: `failed-${round}`, type: "session.step.failed", data });
    }
    await signal.promise;
  };
  const activity: string[] = [];
  const runtime = await createOpenCodeRuntime({ host, onActivity: (line) => activity.push(line.text) });
  const result = await collectAgentRun(runtime, { ...req, model: scenario.model ?? req.model }).then(
    (value) => value,
    (error: unknown) => error,
  );
  for (const subscriber of subscribers) subscriber.close();
  await runtime.close();
  return { result, reports, prompts, activity };
}

test("a quota failure with a switched credential re-prompts the same session once and finishes", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-b" });
  expect(run.result).toMatchObject({ text: "hello from oc", sessionId: "ses-1" });
  expect(run.reports).toEqual(["test:profile-a:429"]);
  expect(run.prompts).toHaveLength(2);
  expect(run.prompts[0]).toBe("hi");
  expect(run.prompts[1]).toContain("continue from where you stopped");
  expect(run.activity.filter((text) => text.startsWith("Usage limit"))).toEqual(["Usage limit reached; switched account and continuing."]);
});

test("an OpenCode provider.quota failure with the status only in the body still switches and continues", async () => {
  const body = JSON.stringify({ type: "error", error: { type: "usage_limit_reached" }, status_code: 429 });
  const error = { type: "provider.quota", message: "The usage limit has been reached", response: { body } };
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-b", error });
  expect(run.result).toMatchObject({ text: "hello from oc", sessionId: "ses-1" });
  expect(run.reports).toEqual(["test:profile-a:undefined"]);
  expect(run.prompts).toHaveLength(2);
});

test("a quota failure without a switch fails the run and replays nothing", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => undefined });
  expect(run.result).toBeInstanceOf(Error);
  expect(String(run.result)).toContain("writer failed");
  expect(run.reports).toEqual(["test:profile-a:429"]);
  expect(run.prompts).toEqual(["hi"]);
  expect(run.activity.filter((text) => text.startsWith("Usage limit"))).toEqual([]);
});

test("native Claude quota fails closed even if a host claims another account was selected", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-b", model: "claude-agent/same-model" });
  expect(run.result).toBeInstanceOf(Error);
  expect(run.reports).toEqual(["claude-agent:profile-a:429"]);
  expect(run.prompts).toEqual(["hi"]);
  expect(run.activity.filter((text) => text.startsWith("Usage limit"))).toEqual([]);
});

test("a switch while the session recovered by itself does not re-prompt", async () => {
  const run = await quotaRun({ events: 1, failed: 0, switchTo: () => "profile-b" });
  expect(run.result).toMatchObject({ text: "hello from oc" });
  expect(run.prompts).toEqual(["hi"]);
});

test("each continuation reports against the credential that just failed and the loop is bounded", async () => {
  const run = await quotaRun({ events: 20, failed: 20, switchTo: (n) => `profile-${n}` });
  expect(run.result).toBeInstanceOf(Error);
  expect(run.prompts).toHaveLength(9);
  expect(run.reports.slice(0, 3)).toEqual(["test:profile-a:429", "test:profile-1:429", "test:profile-2:429"]);
  expect(run.reports).toHaveLength(9);
});

test("a report naming the credential already in use does not continue", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-a" });
  expect(run.result).toBeInstanceOf(Error);
  expect(run.prompts).toEqual(["hi"]);
});
