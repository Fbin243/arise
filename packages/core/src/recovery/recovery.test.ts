import { describe, expect, it } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { timeExceeded } from "../exec/limits.js";
import { classifyStepError } from "./classify.js";
import { backoffMs, parsePause } from "./policy.js";
import { BUILD, hang, setup } from "./test-support.js";

describe("error classification", () => {
  it("separates transient, quota and permanent errors", () => {
    expect(classifyStepError("agent worker failed: read ECONNRESET").kind).toBe("transient");
    expect(classifyStepError("HTTP 503 Service Unavailable").kind).toBe("transient");
    expect(classifyStepError("429 Too Many Requests: rate limit").kind).toBe("transient");
    expect(classifyStepError("Overloaded, please retry").kind).toBe("transient");
    expect(classifyStepError("insufficient_quota: You exceeded your current quota (429)").kind).toBe("quota");
    expect(classifyStepError("Your credit balance is too low").kind).toBe("quota");
    expect(classifyStepError("invalid api key").kind).toBe("quota");
    expect(classifyStepError("prompt is too long: maximum context length exceeded").kind).toBe("fatal");
    expect(classifyStepError("read-only agent scout modified the worktree").kind).toBe("fatal");
  });

  it("backs off exponentially with jitter", () => {
    const policy = { max: 3, backoffSec: [30, 120, 480] };
    expect(backoffMs(policy, 1, () => 0.5)).toBe(30_000);
    expect(backoffMs(policy, 2, () => 0.5)).toBe(120_000);
    expect(backoffMs(policy, 9, () => 0.5)).toBe(480_000);
    expect(backoffMs(policy, 1, () => 0)).toBe(24_000);
    expect(backoffMs(policy, 1, () => 1)).toBe(36_000);
  });
});

describe("step timeout", () => {
  it("aborts a hung agent and blocks with the timeout reason", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n    timeout: 30ms\n",
    });
    const aborted = hang(t.runtime, 1);
    await t.dispatcher.idle();
    expect(aborted).toEqual(["sess-1"]);
    expect(t.status()["build"]).toBe("timeout");
    const q = t.store.quests.must(t.questId);
    expect(q.needs_human).toBe(1);
    expect(q.needs_human_reason).toContain("build timed out");
    expect(t.kinds()).toContain("timeout");
  });

  it("aborts a hung agent on the runtime that owns its session, not on the default one", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: remote\n    timeout: 30ms\n",
      agents: { "agents/remote.yaml": "id: remote\nmodel: test/work\nruntime: opencode\npermissions:\n  workspace: write\n" },
    });
    const aborted: string[] = [];
    const remote: AgentRuntime = {
      id: "opencode",
      capabilities: FULL_RUNTIME_CAPS,
      async *start(req) {
        req.onSession?.("remote-1");
        await new Promise(() => undefined);
        yield { type: "done", runId: req.runId };
      },
      abort: (id) => {
        aborted.push(id);
        return Promise.resolve();
      },
    };
    t.fake.runtimeRegistry.register(remote);
    const defaultAborted = hang(t.runtime, 0);
    t.store.quests.patch(t.questId, { completed: 0 });
    t.dispatcher.reArise(t.questId, { fromStart: true });
    await t.dispatcher.idle();
    expect(aborted).toEqual(["remote-1"]);
    expect(defaultAborted).toEqual([]);
    expect(t.status()["build"]).toBe("timeout");
  });

  it("follows on.timeout with a bounded loop", async () => {
    const t = setup({
      pipelineYaml:
        'steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n    on:\n      timeout:\n        goto: build\n        prompt: "again: {{detail}}"\n        maxLoops: 1\n    timeout: 30ms\n',
    });
    hang(t.runtime, 1);
    await t.dispatcher.idle();
    expect(t.status()["build"]).toBe("success");
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    expect(t.store.stepState.loopCount(t.questId, "build", "timeout")).toBe(1);
  });

  it("gives up when the timeout loop is exhausted", async () => {
    const t = setup({
      pipelineYaml:
        "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n    on:\n      timeout:\n        goto: build\n        maxLoops: 1\n        exhausted: gave up\n    timeout: 30ms\n",
    });
    hang(t.runtime, 5);
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("gave up");
  });

  it("detects an agent that stopped producing activity", async () => {
    const t = setup({
      pipelineYaml:
        "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n    timeout: 0m\n    idle: 30ms\n",
    });
    const aborted = hang(t.runtime, 1);
    t.runtime.activityAt = () => Date.now() - 60_000;
    await t.dispatcher.idle();
    expect(aborted).toEqual(["sess-1"]);
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("no agent activity");
  });

  it("does not flag an agent that keeps producing activity", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n    idle: 30s\n",
    });
    t.runtime.activityAt = () => Date.now();
    await t.dispatcher.idle();
    expect(t.status()["build"]).toBe("success");
  });

  it("enforces the quest time limit while a step is running", async () => {
    const t = setup({
      pipelineYaml:
        "limits:\n  maxMinutes: 1\nsteps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n    timeout: 0m\n",
      config: "limits:\n  stepIdleMin: 0\n",
    });
    const aborted = hang(t.runtime, 1);
    const runAgent = t.runtime.runAgent.bind(t.runtime);
    t.runtime.runAgent = (args) => {
      const pending = runAgent(args);
      t.store.quests.patch(t.questId, { started_at: Date.now() - 120_000 });
      return pending;
    };
    await t.dispatcher.idle();
    expect(aborted).toEqual(["sess-1"]);
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("quest time limit reached");
  });

  it("does not count paused clock time against the quest limit", async () => {
    const t = setup({
      pipelineYaml:
        "limits:\n  maxMinutes: 1\nsteps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: worker\n",
    });
    await t.dispatcher.idle();
    t.store.quests.patch(t.questId, { started_at: Date.now() - 3_600_000, wait_since: null });
    expect(timeExceeded(t.pipeline.engineDeps, t.questId)).toBe(true);
    t.store.quests.patch(t.questId, { wait_since: Date.now() });
    expect(timeExceeded(t.pipeline.engineDeps, t.questId)).toBe(false);
  });

  it("kills a running script when the step is interrupted", async () => {
    const t = setup({ pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      run: slow.sh\n    timeout: 5m\n" });
    let seen: AbortSignal | undefined;
    t.fake.ports.script.run = (a) => {
      seen = a.signal;
      return new Promise((resolve) => {
        a.signal?.addEventListener("abort", () => resolve({ exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false }));
      });
    };
    await new Promise((r) => setTimeout(r, 40));
    expect(t.pipeline.interrupt(t.questId, "stuck")).toBe(1);
    await t.dispatcher.idle();
    expect(seen?.aborted).toBe(true);
    expect(t.status()["job"]).toBe("timeout");
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("stuck");
  });

  it("pauses a running step by hand, freezes the clock and resumes later", async () => {
    const t = setup({ pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      run: slow.sh\n    timeout: 5m\n" });
    let calls = 0;
    t.fake.ports.script.run = (a) => {
      calls += 1;
      if (calls > 1) return Promise.resolve({ exitCode: 0, stdout: "ok", stderr: "", timedOut: false, truncated: false });
      return new Promise((resolve) => {
        a.signal?.addEventListener("abort", () => resolve({ exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false }));
      });
    };
    await new Promise((r) => setTimeout(r, 40));
    t.dispatcher.controls.pause(t.questId);
    await t.dispatcher.idle();
    const paused = t.store.quests.must(t.questId);
    expect(paused.needs_human).toBe(0);
    expect(paused.wait_since).not.toBeNull();
    expect(t.status()["job"]).toBe("pending");
    expect(t.dispatcher.tick(Date.now() + 10 * 60_000)).toEqual([]);
    const startedBefore = paused.started_at ?? 0;
    await new Promise((r) => setTimeout(r, 30));
    t.dispatcher.controls.unpause(t.questId);
    await t.dispatcher.idle();
    const done = t.store.quests.must(t.questId);
    expect(t.status()["job"]).toBe("success");
    expect(done.completed).toBe(1);
    expect(done.wait_since).toBeNull();
    expect(done.started_at ?? 0).toBeGreaterThan(startedBefore);
  });

  it("turns a script timeout into a timeout outcome", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      run: slow.sh\n      timeout: 1s\n",
      opts: { script: () => ({ exitCode: null, timedOut: true }) },
    });
    await t.dispatcher.idle();
    expect(t.status()["job"]).toBe("timeout");
  });

  it("settles a watchdog timeout on an active script and notifies the operator", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      run: slow.sh\n    timeout: 1s\n",
    });
    const running = Promise.withResolvers<AbortSignal>();
    t.fake.ports.script.run = ({ signal }) => {
      if (signal === undefined) throw new Error("missing script abort signal");
      return new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve({ exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false }), {
          once: true,
        });
        running.resolve(signal);
      });
    };
    const activeSignal = await running.promise;
    expect(t.status()["job"]).toBe("running");
    await t.dispatcher.idle();
    expect(activeSignal.aborted).toBe(true);
    const detail = "step job exceeded its 1s timeout";
    expect(t.store.steps.list(t.questId)).toEqual([expect.objectContaining({ step_id: "job", status: "timeout", detail })]);
    expect(t.store.questEvents.list(t.questId)).toContainEqual(expect.objectContaining({ kind: "timeout", detail: `job: ${detail}` }));
    expect(t.fake.notes).toContainEqual(
      expect.objectContaining({ kind: "needs_human", questId: t.questId, text: `job timed out: ${detail}`, actions: ["retry", "stop"] }),
    );
  });
});

describe("transient errors", () => {
  const FAST = "recovery:\n  retry: { max: 3, backoffSec: [0.01, 0.01] }\n";

  it("retries with backoff, then succeeds without spending fix loops", async () => {
    const t = setup({ pipelineYaml: BUILD, config: FAST });
    let n = 0;
    const base = t.runtime.runAgent.bind(t.runtime);
    t.runtime.runAgent = (a) => {
      n += 1;
      if (n <= 2) return Promise.reject(new Error("agent worker failed: 503 Service Unavailable"));
      return base(a);
    };
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ build: "pending", check: "pending" });
    expect(parsePause(t.store.stepState.pause(t.questId))).toMatchObject({ reason: "retry", step: "build" });
    expect(t.store.quests.must(t.questId).needs_human).toBe(0);
    t.dispatcher.tick(Date.now() + 1000);
    await t.dispatcher.idle();
    expect(t.status()["build"]).toBe("pending");
    t.dispatcher.tick(Date.now() + 1000);
    await t.dispatcher.idle();
    expect(t.status()).toEqual({ build: "success", check: "success" });
    const q = t.store.quests.must(t.questId);
    expect(q.completed).toBe(1);
    expect(q.fix_loops).toBe(0);
    expect(t.kinds().filter((k) => k === "retry")).toHaveLength(2);
    expect(t.store.stepState.counter(t.questId, "build", "retry")).toBe(0);
    const path = t.store.transitions
      .list(t.questId)
      .filter((r) => r.stepId === "build")
      .map((r) => `${r.from}>${r.to}:${r.event}`);
    expect(path).toEqual([
      "pending>pending:reset:restart",
      "pending>ready:ready",
      "ready>running:start",
      "running>retry_wait:failure:transient",
      "retry_wait>ready:timer",
      "ready>running:start",
      "running>retry_wait:failure:transient",
      "retry_wait>ready:timer",
      "ready>running:start",
      "running>succeeded:outcome:success",
    ]);
  });

  it("resumes the same session with a short prompt", async () => {
    const t = setup({ pipelineYaml: BUILD, config: FAST });
    t.store.quests.patch(t.questId, { session_id: "sess-9" });
    let n = 0;
    const base = t.runtime.runAgent.bind(t.runtime);
    t.runtime.runAgent = (a) => {
      n += 1;
      if (n === 1) return Promise.reject(new Error("ECONNRESET"));
      return base(a);
    };
    await t.dispatcher.idle();
    t.dispatcher.tick(Date.now() + 1000);
    await t.dispatcher.idle();
    expect(t.fake.prompts.at(-1)?.prompt).toContain("Continue where you left off");
  });

  it("fails the step after the retry budget is spent", async () => {
    const t = setup({ pipelineYaml: BUILD, config: "recovery:\n  retry: { max: 1, backoffSec: [0.01] }\n" });
    t.runtime.runAgent = () => Promise.reject(new Error("fetch failed"));
    await t.dispatcher.idle();
    t.dispatcher.tick(Date.now() + 1000);
    await t.dispatcher.idle();
    expect(t.status()["build"]).toBe("fail");
    expect(t.store.stepState.state(t.questId, "build")).toBe("failed");
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("gave up after 1 retries");
  });

  it("treats a permanent error as a block", async () => {
    const t = setup({ pipelineYaml: BUILD, config: FAST });
    t.runtime.runAgent = () => Promise.reject(new Error("prompt is too long"));
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("error: prompt is too long");
    expect(t.store.stepState.pause(t.questId)).toBeUndefined();
  });

  it("retries a script that exits 75 and one that answers retry", async () => {
    let calls = 0;
    const t = setup({
      pipelineYaml:
        "steps:\n  - id: job\n    retry:\n      max: 3\n      backoff:\n        - 10ms\n    uses: script\n    with:\n      run: net.sh\n",
      opts: {
        script: () => {
          calls += 1;
          if (calls === 1) return { exitCode: 75, stderr: "busy" };
          if (calls === 2) return { stdout: JSON.stringify({ outcome: "retry", detail: "queue full" }) };
          return { stdout: "done" };
        },
      },
    });
    await t.dispatcher.idle();
    expect(t.status()["job"]).toBe("pending");
    t.dispatcher.tick(Date.now() + 1000);
    await t.dispatcher.idle();
    t.dispatcher.tick(Date.now() + 1000);
    await t.dispatcher.idle();
    expect(t.status()["job"]).toBe("success");
    expect(calls).toBe(3);
  });

  it("keeps a waiting script waiting when a poll fails transiently", async () => {
    let calls = 0;
    const t = setup({
      pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      run: poll.sh\n",
      opts: {
        script: () => {
          calls += 1;
          if (calls === 1) return { stdout: JSON.stringify({ outcome: "wait" }) };
          if (calls === 2) return { exitCode: 75 };
          return { stdout: "ok" };
        },
      },
    });
    await t.dispatcher.idle();
    expect(t.status()["job"]).toBe("wait");
    await t.pipeline.advance(t.questId);
    expect(t.status()["job"]).toBe("wait");
    expect(t.store.stepState.counter(t.questId, "job", "retry")).toBe(1);
    expect(t.store.quests.must(t.questId).needs_human).toBe(0);
    await t.pipeline.advance(t.questId);
    expect(t.status()["job"]).toBe("success");
    expect(t.store.stepState.counter(t.questId, "job", "retry")).toBe(0);
  });

  it("tries fallback models before pausing", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: build\n    uses: agent\n    with:\n      prompt: build\n      agent: backup\n",
      agents: { "agents/backup.yaml": "id: backup\nmodel: test/one\nfallbackModels:\n  - test/two\npermissions:\n  workspace: write\n" },
    });
    const models: string[] = [];
    t.runtime.runAgent = (a) => {
      models.push(a.model);
      if (a.model === "test/one") return Promise.reject(new Error("insufficient_quota"));
      return Promise.resolve({ sessionId: "s", text: "ok", costUsd: 0, tokens: 0 });
    };
    await t.dispatcher.idle();
    expect(models).toEqual(["test/one", "test/two"]);
    expect(t.status()["build"]).toBe("success");
    expect(t.kinds()).toContain("fallback");
  });
});

describe("quota pause", () => {
  it("pauses the quest, notifies and resumes after the cooldown", async () => {
    const t = setup({ pipelineYaml: BUILD, config: "recovery:\n  quotaCooldownMin: 30\n" });
    let broke = true;
    const base = t.runtime.runAgent.bind(t.runtime);
    t.runtime.runAgent = (a) => (broke ? Promise.reject(new Error("You exceeded your current quota")) : base(a));
    await t.dispatcher.idle();
    expect(t.status()["build"]).toBe("pending");
    const pause = parsePause(t.store.stepState.pause(t.questId));
    expect(pause).toMatchObject({ reason: "quota", step: "build" });
    expect(pause?.until ?? 0).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect(t.store.quests.must(t.questId).wait_since).not.toBeNull();
    expect(t.fake.notes.at(-1)?.text).toContain("paused (quota)");
    expect(t.dispatcher.tick(Date.now() + 60_000)).toEqual([]);
    broke = false;
    expect(t.dispatcher.tick(Date.now() + 31 * 60_000)).toEqual([t.questId]);
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    expect(t.store.stepState.pause(t.questId)).toBeUndefined();
    expect(t.store.quests.must(t.questId).wait_since).toBeNull();
    expect(t.kinds()).toContain("paused");
    expect(t.kinds()).toContain("resumed");
    const events = t.store.transitions
      .list(t.questId)
      .filter((r) => r.stepId === "build")
      .map((r) => `${r.from}>${r.to}:${r.event}`);
    expect(events).toContain("running>paused:failure:quota");
    expect(events).toContain("paused>ready:resume");
  });

  it("resumes immediately when the user retries", async () => {
    const t = setup({ pipelineYaml: BUILD });
    let broke = true;
    const base = t.runtime.runAgent.bind(t.runtime);
    t.runtime.runAgent = (a) => (broke ? Promise.reject(new Error("credit balance is too low")) : base(a));
    await t.dispatcher.idle();
    broke = false;
    t.dispatcher.reArise(t.questId);
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("asks for a human after repeated pauses", async () => {
    const t = setup({ pipelineYaml: BUILD, config: "recovery:\n  maxQuotaPauses: 1\n  quotaCooldownMin: 1\n" });
    t.runtime.runAgent = () => Promise.reject(new Error("insufficient_quota"));
    await t.dispatcher.idle();
    t.dispatcher.tick(Date.now() + 120_000);
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("quota or credit error persists");
  });
});
