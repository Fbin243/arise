import { expect, test } from "bun:test";
import { type ActionDefinition, type StepContext, caps } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { kernel } from "../exec/kernel-cap.js";
import { manifestAction } from "./manifests.js";

function manifest(requires: string[] = [], required: string[] = []): ActionDefinition {
  return manifestAction({
    id: "demo.echo",
    with: { type: "object" },
    outputs: { type: "object", required, properties: { text: { type: "string" } } },
    run: "echo.py",
    protocol: 2,
    requires,
  });
}

function harness(out: ScriptOutput, entering = true) {
  const effects: string[] = [];
  const calls: Array<Record<string, unknown>> = [];
  const ctx: StepContext = {
    with: { text: "hi" },
    config: {},
    quest: {
      id: "q",
      repoId: "",
      repoPath: "/repo",
      title: "t",
      prompt: "p",
      ref: null,
      workdir: null,
      pipeline: "pl",
      sessionId: null,
      stage: "s",
      fixLoops: 0,
      needsHuman: false,
    },
    step: { id: "a", stage: "a", rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering,
    facts: { get: () => undefined, all: () => ({ k: 1 }) },
    steps: { prev: { n: 1 } },
    signal: new AbortController().signal,
    use: <I>(cap: { id: string }): I => {
      if (cap.id === caps.scripts.id) {
        return {
          run: async (call: Record<string, unknown>) => {
            calls.push(call);
            return out;
          },
        } as I;
      }
      if (cap.id === caps.facts.id) return { set: (key: string) => effects.push(`set:${key}`), remove: () => undefined } as I;
      if (cap.id === caps.events.id) return { emit: (name: string) => effects.push(`emit:${name}`) } as I;
      if (cap.id === caps.channels.id) return { send: async (m: { text: string }) => void effects.push(`send:${m.text}`) } as I;
      if (cap.id === kernel.id) {
        return {
          questFields: () => ({ fromKernel: "yes" }),
          switchRepo: async (path: string) => void effects.push(`repo:${path}`),
          watches: {
            ensure: (r: { every: string }) => effects.push(`ensure:${r.every}`),
            drop: () => effects.push("drop"),
          },
        } as I;
      }
      throw new Error(`capability ${cap.id} is not declared`);
    },
  };
  return { ctx, effects, calls };
}

const json = (value: Record<string, unknown>): ScriptOutput => ({ kind: "json", value });

test("v2 manifest sends the shared envelope with params and the protocol", async () => {
  const h = harness(json({ outcome: "success", outputs: { text: "x" } }));
  expect(await manifest().run(h.ctx)).toEqual({ kind: "success", detail: "", outputs: { text: "x" } });
  expect(h.calls[0]).toMatchObject({ protocol: 2, run: "echo.py", cwd: "/repo" });
  const input = h.calls[0]?.["input"] as Record<string, unknown>;
  expect(Object.keys(input).sort()).toEqual(["dir", "entering", "facts", "input", "params", "quest", "step", "steps"]);
  expect(input["params"]).toEqual({ text: "hi" });
  expect(input["quest"]).toEqual({ id: "q", title: "t", prompt: "p", ref: null, plan: null });
});

test("v2 manifest adds kernel quest fields only when kernel is declared", async () => {
  const h = harness(json({}));
  await manifest(["kernel"]).run(h.ctx);
  const input = h.calls[0]?.["input"] as { quest: Record<string, unknown> };
  expect(input.quest["fromKernel"]).toBe("yes");
});

test("v2 manifest treats text and silent output as success with empty outputs", async () => {
  expect(await manifest().run(harness({ kind: "text", text: "plain" }).ctx)).toEqual({ kind: "success", detail: "plain", outputs: {} });
  expect(await manifest().run(harness({ kind: "silent" }).ctx)).toEqual({ kind: "success", detail: "", outputs: {} });
});

test("v2 manifest reports missing required outputs for text output and for json without outputs", async () => {
  await expect(manifest([], ["text"]).run(harness({ kind: "text", text: "plain" }).ctx)).rejects.toThrow("required property 'text'");
  await expect(manifest([], ["text"]).run(harness(json({ outcome: "success" })).ctx)).rejects.toThrow("required property 'text'");
  expect((await manifest([], ["text"]).run(harness(json({ outcome: "fail", detail: "no" })).ctx)).kind).toBe("fail");
});

test("v2 manifest returns unknown outcomes as failures and accepts halt and retry", async () => {
  const unknown = await manifest().run(harness(json({ outcome: "nope" })).ctx);
  expect(unknown.kind).toBe("fail");
  expect(unknown.detail).toContain('unknown outcome "nope"');
  expect(await manifest().run(harness(json({ outcome: "halt", detail: "stop" })).ctx)).toEqual({ kind: "halt", detail: "stop" });
  expect(await manifest().run(harness(json({ outcome: "retry", detail: "later" })).ctx)).toEqual({ kind: "retry", detail: "later" });
});

test("v2 manifest maps process failures like the script action", async () => {
  const kinds = async (out: ScriptOutput) => (await manifest().run(harness(out).ctx)).kind;
  expect(await kinds({ kind: "failed", detail: "t", timedOut: true })).toBe("timeout");
  expect(await kinds({ kind: "failed", detail: "t", transient: true })).toBe("retry");
  expect(await kinds({ kind: "failed", detail: "exit 1: boom" })).toBe("fail");
});

test("v2 manifest applies declared effects and rejects undeclared ones before any side effect", async () => {
  const value = { facts: { a: 1 }, events: [{ name: "e" }], notify: "n", repo: "/r", outputs: { text: "x" } };
  const all = harness(json(value));
  expect((await manifest(["facts", "events", "channels", "kernel"]).run(all.ctx)).kind).toBe("success");
  expect(all.effects).toEqual(["set:a", "repo:/r", "emit:e", "send:n", "drop"]);
  const cases: Array<[string[], string]> = [
    [["events", "channels", "kernel"], "facts (requires facts)"],
    [["facts", "channels", "kernel"], "events (requires events)"],
    [["facts", "events", "kernel"], "notify (requires channels)"],
    [["facts", "events", "channels"], "repo (requires kernel)"],
  ];
  for (const [requires, missing] of cases) {
    const h = harness(json(value));
    const result = await manifest(requires).run(h.ctx);
    expect(result.kind).toBe("fail");
    expect(result.detail).toContain(missing);
    expect(h.effects.filter((e) => e !== "drop")).toEqual([]);
  }
});

test("v2 manifest wait needs kernel and ensures a watch from stdout every", async () => {
  const noKernel = await manifest().run(harness(json({ outcome: "wait" })).ctx);
  expect(noKernel.kind).toBe("fail");
  expect(noKernel.detail).toContain("requires kernel");
  const waiting = harness(json({ outcome: "wait", every: "30s" }));
  expect((await manifest(["kernel"]).run(waiting.ctx)).kind).toBe("wait");
  expect(waiting.effects).toEqual(["ensure:30s"]);
  const fallback = harness(json({ outcome: "wait" }));
  await manifest(["kernel"]).run(fallback.ctx);
  expect(fallback.effects).toEqual(["ensure:60s"]);
  const bad = harness(json({ outcome: "wait", every: "soon" }));
  const result = await manifest(["kernel"]).run(bad.ctx);
  expect(result.kind).toBe("fail");
  expect(bad.effects).toEqual(["drop"]);
});

test("v2 manifest keeps the watch across a retry that is not the first entry", async () => {
  const again = harness(json({ outcome: "retry" }), false);
  await manifest(["kernel"]).run(again.ctx);
  expect(again.effects).toEqual([]);
  const first = harness(json({ outcome: "retry" }), true);
  await manifest(["kernel"]).run(first.ctx);
  expect(first.effects).toEqual(["drop"]);
});
