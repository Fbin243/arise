import { expect, test } from "bun:test";
import { join } from "node:path";
import { parseConfig } from "../config.js";
import { ConfigError } from "../fsm/errors.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { mustAgent, steerPrompt } from "./agent-run.js";
import { BUILD, setup } from "../recovery/test-support.js";
import type { EngineDeps } from "./deps.js";

test("mustAgent rejects unknown refs", () => {
  const home = tree(AGENTS);
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const d = { ...registries, store, life: new Lifecycle(store), config: parseConfig("") } as EngineDeps;
  expect(mustAgent(d, "worker").id).toBe("worker");
  expect(() => mustAgent(d, "ghost")).toThrow(ConfigError);
});

function stall(t: ReturnType<typeof setup>, settle: "reject" | "resolve") {
  const calls: { prompt: string; sessionId: string | undefined }[] = [];
  const aborted: string[] = [];
  const base = t.runtime.runAgent.bind(t.runtime);
  let entered: () => void = () => undefined;
  const started = new Promise<void>((r) => {
    entered = r;
  });
  let release: () => void = () => undefined;
  t.runtime.runAgent = (a) => {
    calls.push({ prompt: a.prompt, sessionId: a.sessionId });
    if (calls.length > 1) return base(a);
    a.onSession?.("sess-1");
    entered();
    return new Promise((resolve, reject) => {
      release = () =>
        settle === "reject"
          ? reject(new Error("aborted"))
          : resolve({ sessionId: "sess-1", text: "half done", costUsd: 0, tokens: 0, needsInput: false });
    });
  };
  t.runtime.abort = async (id) => {
    aborted.push(id);
    release();
  };
  return { calls, aborted, started };
}

test.each(["reject", "resolve"] as const)("steering interrupts the running turn and re-prompts the same session (%s)", async (mode) => {
  const t = setup({ pipelineYaml: BUILD });
  const s = stall(t, mode);
  await s.started;
  expect(await t.pipeline.steer(t.questId, "go left")).toBe(1);
  await t.dispatcher.idle();
  expect(s.aborted).toEqual(["sess-1"]);
  expect(s.calls).toHaveLength(2);
  expect(s.calls[1]).toEqual({ prompt: steerPrompt(["go left"]), sessionId: "sess-1" });
  expect(t.status()).toEqual({ build: "success", check: "success" });
  expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "steer" && e.detail === "build: go left")).toBe(true);
});

test("steering reaches nothing when no agent turn is running", async () => {
  const t = setup({ pipelineYaml: BUILD });
  await t.dispatcher.idle();
  expect(await t.pipeline.steer(t.questId, "go left")).toBe(0);
});

test("a failed abort is recorded and the steer still lands after the turn", async () => {
  const t = setup({ pipelineYaml: BUILD });
  const s = stall(t, "resolve");
  const abort = t.runtime.abort.bind(t.runtime);
  t.runtime.abort = async (id) => {
    await abort(id);
    throw new Error("abort refused");
  };
  await s.started;
  expect(await t.pipeline.steer(t.questId, "go right")).toBe(1);
  await t.dispatcher.idle();
  expect(s.calls[1]?.prompt).toBe(steerPrompt(["go right"]));
  expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "runtime.abort" && e.detail === "abort refused")).toBe(true);
});

test("a guardrail retry continues the session the first attempt created", async () => {
  const root = tree({ "guardrails/gate.yaml": "run: gate.py\non: [afterAgent]\n" });
  const t = setup({ pipelineYaml: BUILD, config: "guardrails: [gate]\n" });
  t.pipeline.engineDeps.guardrailFile = () => join(root, "guardrails/gate.yaml");
  let verdicts = 0;
  t.pipeline.engineDeps.ports.script.run = async () => ({
    exitCode: 0,
    stdout: JSON.stringify(verdicts++ === 0 ? { decision: "retry", reason: "too short" } : { decision: "allow" }),
    stderr: "",
    timedOut: false,
    truncated: false,
  });
  const seen: (string | undefined)[] = [];
  const base = t.runtime.runAgent.bind(t.runtime);
  t.runtime.runAgent = async (a) => {
    seen.push(a.sessionId);
    return { ...(await base(a)), sessionId: "sess-created" };
  };
  try {
    await t.dispatcher.idle();
    expect(seen).toEqual([undefined, "sess-created"]);
    expect(t.status()).toEqual({ build: "success", check: "success" });
  } finally {
    t.store.close();
  }
});
