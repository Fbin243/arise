import { describe, expect, it } from "bun:test";
import type { ScriptRunArgs } from "@arise/sdk";
import { EventBus } from "../bus.js";
import { parseConfig } from "../config.js";
import { WatchService } from "../watch/service.js";
import { bindWaitWatch, waitKey } from "./wait-watch.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { Lifecycle } from "../lifecycle.js";
import { QuestExecutor } from "../quest-executor.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import { ActionRegistry as KindRegistry } from "../actions/registry.js";

const PIPELINE = [
  "steps:",
  "  - id: build",
  "    uses: script",
  "    with:",
  "      run: build.sh",
  "      args:",
  '        - "{{title}}"',
  "        - fixed",
  "      env:",
  `        TOKEN: \${TOKEN}`,
  "      every: 30s",
  "    on:",
  "      revise:",
  "        goto: build",
  '        prompt: "retry: {{detail}}"',
  "        maxLoops: 2",
  "  - id: after",
  "    needs:",
  "      - build",
  "    uses: channel.send",
  "    with:",
  "      message: finished",
].join("\n");

interface Reply {
  stdout?: string;
  exitCode?: number | null;
  stderr?: string;
  timedOut?: boolean;
}

function setup(replies: Reply[], yaml = PIPELINE, useRepo?: (path: string) => Promise<string>) {
  const queue = [...replies];
  const calls: ScriptRunArgs[] = [];
  const fake = makeFakePorts({
    script: (a) => {
      calls.push(a);
      return queue.shift() ?? {};
    },
  });
  const home = tree({ ...AGENTS, "pipelines/p.yaml": yaml });
  const registries = loadRegistries(standardLayers(home, null), {}, new KindRegistry().sets());
  const store = new Store();
  const life = new Lifecycle(store);
  const bus = new EventBus(store);
  bus.validate = (name) => (name.startsWith("custom.") ? null : "undeclared event");
  let clock = 1_000_000;
  const watches = new WatchService(store, {
    now: () => clock,
    active: () => true,
    execute: async () => ({ detail: "", events: 0, state: undefined, done: false, silent: true }),
  });
  const pipeline = new QuestExecutor({
    store,
    life,
    ports: fake.ports,
    runtimeRegistry: fake.runtimeRegistry,
    channelSet: fake.channels,
    config: parseConfig(""),
    stopFileExists: () => false,
    registries,
    bus,
    watches: bindWaitWatch({ store, watches, now: () => clock }),
    env: (n) => (n === "TOKEN" ? "tok" : undefined),
    home,
    ...(useRepo === undefined ? {} : { useRepo }),
  });
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "ship it", "p");
  const status = () => Object.fromEntries(store.steps.list(questId).map((s) => [s.step_id, s.status]));
  const detail = (id: string) => store.steps.list(questId).find((s) => s.step_id === id)?.detail;
  return { store, pipeline, fake, calls, watches, questId, status, detail, bus, home, tick: () => (clock += 31_000) };
}

describe("script step", () => {
  it("sends the quest envelope, expands keys and treats plain text as success", async () => {
    const t = setup([{ stdout: "all good\n" }]);
    t.store.facts.set(t.questId, "plan.text", "the plan");
    await t.pipeline.run(t.questId);
    expect(t.status()).toEqual({ build: "success", after: "success" });
    expect(t.detail("build")).toBe("all good");
    const call = t.calls[0];
    expect(call?.path).toBe("build.sh");
    expect(call?.cwd).toBe("/tmp/fake-worktree");
    expect(call?.args).toEqual([expect.any(String), "fixed"]);
    expect(call?.env).toMatchObject({ TOKEN: "tok", ARISE_KIND: "step", ARISE_PROTOCOL: "1", ARISE_STEP_ID: "build" });
    const input = JSON.parse(call?.input ?? "{}");
    expect(input).toMatchObject({ protocol: 1, kind: "step", step: { id: "build" }, entering: true, input: null });
    expect(input.quest).toMatchObject({ id: t.questId, prompt: "ship it", plan: "the plan" });
    expect(input.facts["plan.text"]).toBe("the plan");
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("applies structured results: facts, events and notifications", async () => {
    const out = {
      outcome: "success",
      detail: "built",
      facts: { "build.id": 7, "plan.text": null },
      events: [{ name: "custom.built", payload: { id: 7 }, key: "b7" }, { name: "bad.name" }],
      notify: "build 7 done",
    };
    const t = setup([{ stdout: JSON.stringify(out) }]);
    t.store.facts.set(t.questId, "plan.text", "x");
    await t.pipeline.run(t.questId);
    expect(t.store.facts.get(t.questId, "build.id")).toBe(7);
    expect(t.store.facts.get(t.questId, "plan.text")).toBeUndefined();
    expect(t.store.events.bus(["custom.built"], 0).map((e) => e.payload)).toEqual([{ id: 7 }]);
    expect(t.fake.notes.some((n) => n.text === "build 7 done")).toBe(true);
    expect(t.detail("build")).toContain("events rejected");
  });

  it("moves the quest to the repository a script names", async () => {
    let target = "";
    const t = setup([{ stdout: '{"outcome":"success","repo":"/other"}' }], PIPELINE, async (path) => {
      target = path;
      return t.store.repos.add(path, "other");
    });
    t.store.stepState.setSession(t.questId, "plan", "old");
    await t.pipeline.run(t.questId);
    const q = t.store.quests.must(t.questId);
    expect(target).toBe("/other");
    expect(q.repo_id).toBe(t.store.repos.all().find((r) => r.path === "/other")?.id ?? "");
    expect(q.session_id).toBeNull();
    expect(t.store.stepState.session(t.questId, "plan")).toBeUndefined();
    expect(t.status()["build"]).toBe("success");
  });

  it("fails the step when the repository cannot be used", async () => {
    const t = setup([{ stdout: '{"repo":"/nowhere"}' }], PIPELINE, async () => {
      throw new Error("not a git repository");
    });
    await t.pipeline.run(t.questId);
    expect(t.status()["build"]).toBe("fail");
    expect(t.detail("build")).toContain("cannot switch repository: not a git repository");
  });

  it("stays silent on empty output and [SILENT]", async () => {
    const t = setup([{ stdout: "[SILENT]" }]);
    await t.pipeline.run(t.questId);
    expect(t.status()["build"]).toBe("success");
    expect(t.detail("build")).toBe("");
  });

  it("fails on a non-zero exit, on a timeout and on an unknown outcome", async () => {
    const t = setup([{ exitCode: 2, stderr: "kaput" }]);
    await t.pipeline.run(t.questId);
    expect(t.status()["build"]).toBe("fail");
    expect(t.detail("build")).toBe("exit 2: kaput");
    expect(t.store.quests.must(t.questId).needs_human).toBe(1);
    const slow = setup([{ exitCode: null, timedOut: true }]);
    await slow.pipeline.run(slow.questId);
    expect(slow.detail("build")).toBe("timed out after 300s");
    const odd = setup([{ stdout: '{"outcome":"maybe"}' }]);
    await odd.pipeline.run(odd.questId);
    expect(odd.detail("build")).toContain('unknown outcome "maybe" (use success, fail, revise, wait or retry)');
  });

  it("loops on revise with the detail as input", async () => {
    const t = setup([{ stdout: '{"outcome":"revise","detail":"lint failed"}' }, { stdout: "ok" }]);
    await t.pipeline.run(t.questId);
    expect(t.status()).toEqual({ build: "success", after: "success" });
    expect(t.store.stepState.loopCount(t.questId, "build", "revise")).toBe(1);
    const second = JSON.parse(t.calls[1]?.input ?? "{}");
    expect(second.input).toMatchObject({ prompt: "retry: lint failed" });
    expect(t.store.quests.must(t.questId).fix_loops).toBe(1);
  });

  it("rejects the unsupported changes outcome without looping", async () => {
    const t = setup([{ stdout: '{"outcome":"changes","detail":"lint failed"}' }, { stdout: "ok" }]);
    await t.pipeline.run(t.questId);
    expect(t.status()).toEqual({ build: "fail", after: "pending" });
    expect(t.detail("build")).toContain('unknown outcome "changes" (use success, fail, revise, wait or retry)');
    expect(t.calls).toHaveLength(1);
    expect(t.store.quests.must(t.questId).fix_loops).toBe(0);
  });

  it("waits and is re-run by the poll until it stops returning wait", async () => {
    const t = setup([
      { stdout: '{"outcome":"wait","detail":"queued","facts":{"job":"42"}}' },
      { stdout: '{"outcome":"wait","detail":"running"}' },
      { stdout: '{"outcome":"success","detail":"deployed"}' },
    ]);
    await t.pipeline.run(t.questId);
    expect(t.status()).toEqual({ build: "wait", after: "pending" });
    expect(t.store.watches.list({ questId: t.questId, status: "active" }).map((j) => [j.key, j.watcherId])).toEqual([
      [waitKey(t.questId, "build"), "quest.advance"],
    ]);
    await t.pipeline.advance(t.questId);
    expect(t.status()["build"]).toBe("wait");
    expect(t.detail("build")).toBe("running");
    const rerun = JSON.parse(t.calls[1]?.input ?? "{}");
    expect(rerun).toMatchObject({ entering: false });
    expect(rerun.facts.job).toBe("42");
    await t.pipeline.advance(t.questId);
    expect(t.status()).toEqual({ build: "success", after: "success" });
    expect(t.store.watches.list({ questId: t.questId, status: "active" })).toEqual([]);
    expect(t.calls).toHaveLength(3);
  });

  it("validates that script fields belong to script steps and need run", () => {
    const kinds = new KindRegistry().sets();
    const bad = tree({
      ...AGENTS,
      "pipelines/a.yaml":
        "steps:\n  - id: a\n    uses: channel.send\n    with:\n      run: x.sh\n  - id: b\n    uses: script\n    with: {}\n",
    });
    expect(() => loadRegistries(standardLayers(bad, null), {}, kinds)).toThrow(
      /Unrecognized key\(s\) in object: 'run'[\s\S]*script needs exactly one of run/,
    );
  });
});
