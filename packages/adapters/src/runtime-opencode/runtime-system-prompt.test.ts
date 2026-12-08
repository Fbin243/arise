import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import { createEventStream } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { createOpenCodeRuntime } from "./runtime.js";
import { binding, fakeHost, req, type SessionMetadataStore } from "./runtime-fixture.js";
import { readFingerprint, systemFingerprint } from "./system-prompt.js";

async function promptRecorder(host = fakeHost(), warn: (message: string) => void = () => undefined) {
  const prompts: string[] = [];
  const prompt = host.sessions.prompt;
  host.sessions.prompt = async (input) => {
    prompts.push(input.text);
    return prompt(input);
  };
  return { runtime: await createOpenCodeRuntime({ host, warn }), prompts };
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

function restarted(store: SessionMetadataStore) {
  return promptRecorder(fakeHost("succeeded", store));
}

test("does not resend system text when a fresh runtime resumes a session that already received it", async () => {
  const store: SessionMetadataStore = new Map();
  const first = await promptRecorder(fakeHost("succeeded", store));
  try {
    await collectAgentRun(first.runtime, systemRequest);
    expect(first.prompts).toEqual(["be careful\n\nhi"]);
  } finally {
    await first.runtime.close();
  }
  expect(readFingerprint(store.get("ses-1"))).toEqual(systemFingerprint("writer", "be careful"));
  const second = await restarted(store);
  try {
    await collectAgentRun(second.runtime, resumed);
    await collectAgentRun(second.runtime, { ...resumed, runId: "r3", prompt: "follow-up task" });
    expect(second.prompts).toEqual(["hi", "follow-up task"]);
    expect(readFingerprint(store.get("ses-1"))).toEqual(systemFingerprint("writer", "be careful"));
  } finally {
    await second.runtime.close();
  }
});

test("resends system text after a restart when the agent or the text changed", async () => {
  const store: SessionMetadataStore = new Map();
  const first = await promptRecorder(fakeHost("succeeded", store));
  try {
    await collectAgentRun(first.runtime, systemRequest);
  } finally {
    await first.runtime.close();
  }
  const second = await restarted(store);
  try {
    await collectAgentRun(second.runtime, { ...resumed, agent: "reviewer", prompt: "review" });
    await collectAgentRun(second.runtime, { ...resumed, prompt: "edited", binding: { ...binding, system: "check the details" } });
    expect(second.prompts).toEqual(["be careful\n\nreview", "check the details\n\nedited"]);
    expect(readFingerprint(store.get("ses-1"))).toEqual(systemFingerprint("writer", "check the details"));
  } finally {
    await second.runtime.close();
  }
});

test("warns and still succeeds when the fingerprint cannot be persisted, then resends next time", async () => {
  const host = fakeHost();
  const update = host.sessions.update;
  host.sessions.update = async (input) => {
    if (input.title === undefined) throw new Error("metadata write refused");
    return update(input);
  };
  const warnings: string[] = [];
  const { runtime, prompts } = await promptRecorder(host, (message) => warnings.push(message));
  try {
    const result = await collectAgentRun(runtime, systemRequest);
    expect(result.text).toBe("hello from oc");
    expect(warnings).toEqual(["Session ses-1: could not persist the system prompt fingerprint: metadata write refused"]);
    await collectAgentRun(runtime, resumed);
    expect(prompts).toEqual(["be careful\n\nhi", "be careful\n\nhi"]);
  } finally {
    await runtime.close();
  }
});

function legacyHost(userText: string) {
  const store: SessionMetadataStore = new Map([["ses-1", { questId: "q", agent: "writer" }]]);
  const host = fakeHost("succeeded", store);
  const context = host.sessions.context;
  host.sessions.context = async (input) => {
    const messages = await context(input);
    return [{ id: "old", type: "user", text: userText, time: { created: 0 } }, ...messages];
  };
  return { host, store };
}

test("treats a legacy session whose history already holds the system text as already sent", async () => {
  const { host, store } = legacyHost("be careful\n\nearlier task");
  const { runtime, prompts } = await promptRecorder(host);
  try {
    await collectAgentRun(runtime, resumed);
    expect(prompts).toEqual(["hi"]);
    expect(readFingerprint(store.get("ses-1"))).toEqual(systemFingerprint("writer", "be careful"));
  } finally {
    await runtime.close();
  }
});

test("sends system text to a legacy session whose history does not hold it", async () => {
  const { host, store } = legacyHost("something else entirely");
  const { runtime, prompts } = await promptRecorder(host);
  try {
    await collectAgentRun(runtime, resumed);
    expect(prompts).toEqual(["be careful\n\nhi"]);
    expect(readFingerprint(store.get("ses-1"))).toEqual(systemFingerprint("writer", "be careful"));
  } finally {
    await runtime.close();
  }
});

test("warns and resends when a legacy session history cannot be read", async () => {
  const { host } = legacyHost("be careful");
  let reads = 0;
  const context = host.sessions.context;
  host.sessions.context = async (input) => {
    reads += 1;
    if (reads === 1) throw new Error("history unavailable");
    return context(input);
  };
  const warnings: string[] = [];
  const { runtime, prompts } = await promptRecorder(host, (message) => warnings.push(message));
  try {
    await collectAgentRun(runtime, resumed);
    expect(prompts).toEqual(["be careful\n\nhi"]);
    expect(warnings).toEqual(["Session ses-1: could not inspect history for an earlier system prompt: history unavailable"]);
  } finally {
    await runtime.close();
  }
});

interface CompactionEvent {
  type: string;
  created: number;
  data: { sessionID: string };
}

function compactionEvents(host: Host) {
  const streams: ReturnType<typeof createEventStream<CompactionEvent>>[] = [];
  Object.assign(host.event, {
    subscribe: () => {
      const stream = createEventStream<CompactionEvent>();
      streams.push(stream);
      return stream;
    },
  });
  return {
    emit: (event: CompactionEvent) => streams.forEach((stream) => stream.emit(event)),
    close: () => streams.forEach((stream) => stream.close()),
  };
}

async function settle(until: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !until(); i += 1) await Bun.sleep(5);
}

test("clears the fingerprint when OpenCode compacts the session so the next run resends the system text", async () => {
  const store: SessionMetadataStore = new Map();
  const host = fakeHost("succeeded", store);
  const events = compactionEvents(host);
  const { runtime, prompts } = await promptRecorder(host);
  try {
    await collectAgentRun(runtime, systemRequest);
    expect(readFingerprint(store.get("ses-1"))).toBeDefined();
    events.emit({ type: "session.compaction.ended", created: 1, data: { sessionID: "ses-1" } });
    await settle(() => readFingerprint(store.get("ses-1")) === undefined);
    expect(readFingerprint(store.get("ses-1"))).toBeUndefined();
    expect(store.get("ses-1")?.["questId"]).toBe("q");
    await collectAgentRun(runtime, resumed);
    expect(prompts).toEqual(["be careful\n\nhi", "be careful\n\nhi"]);
  } finally {
    events.close();
    await runtime.close();
  }
});

test("ignores compaction of a session without a fingerprint and warns when clearing fails", async () => {
  const store: SessionMetadataStore = new Map([["ses-1", { questId: "q" }]]);
  const host = fakeHost("succeeded", store);
  const events = compactionEvents(host);
  const warnings: string[] = [];
  const updates: unknown[] = [];
  host.sessions.update = async (input) => {
    updates.push(input);
    throw new Error("update refused");
  };
  const { runtime } = await promptRecorder(host, (message) => warnings.push(message));
  try {
    events.emit({ type: "session.compaction.ended", created: 1, data: { sessionID: "ses-1" } });
    await Bun.sleep(20);
    expect(updates).toEqual([]);
    store.set("ses-1", { systemPrompt: { agent: "writer", hash: "h" } });
    events.emit({ type: "session.compaction.ended", created: 2, data: { sessionID: "ses-1" } });
    await settle(() => warnings.length > 0);
    expect(warnings).toEqual(["Session ses-1: could not clear the system prompt fingerprint after compaction: update refused"]);
  } finally {
    events.close();
    await runtime.close();
  }
});
