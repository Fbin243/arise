import { expect, test } from "bun:test";
import { type StepContext, caps } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { kernel } from "../exec/kernel-cap.js";
import { scriptAction } from "./script.js";

test("script action accepts run or shell but not both", () => {
  expect(scriptAction.id).toBe("script");
  expect(scriptAction.options.parse({ run: "a.py" })).toHaveProperty("run", "a.py");
  expect(scriptAction.options.parse({ shell: "ls" })).toHaveProperty("shell", "ls");
  expect(scriptAction.options.safeParse({ run: "a.py", shell: "ls" }).success).toBe(false);
});

function scriptCtx(out: ScriptOutput, options: Record<string, unknown> = { run: "a.py" }) {
  const inputs: Array<Record<string, unknown>> = [];
  const calls: Array<{ protocol?: number }> = [];
  const watches: string[] = [];
  const facts: string[] = [];
  const ctx: StepContext = {
    with: options,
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
    entering: true,
    facts: { get: () => undefined, all: () => ({ k: 1 }) },
    steps: { prev: { n: 1 } },
    signal: new AbortController().signal,
    use: <I>(cap: { id: string }): I => {
      if (cap.id === caps.scripts.id) {
        return {
          run: async (call: { input: Record<string, unknown>; protocol?: number }) => {
            calls.push(call);
            inputs.push(call.input);
            return out;
          },
        } as I;
      }
      if (cap.id === caps.facts.id) return { set: (key: string) => facts.push(key), remove: (key: string) => facts.push(`-${key}`) } as I;
      if (cap.id === caps.events.id) return { emit: () => undefined } as I;
      if (cap.id === kernel.id) {
        return {
          questFields: () => ({ extra: "x" }),
          watches: { ensure: (r: { every: string }) => watches.push(`ensure:${r.every}`), drop: () => watches.push("drop") },
        } as I;
      }
      throw new Error(cap.id);
    },
  };
  return { ctx, inputs, calls, watches, facts };
}

test("v1 script action rejects unknown outcomes and halt, and treats text as success", async () => {
  const unknown = scriptCtx({ kind: "json", value: { outcome: "nope", facts: { a: 1 } } });
  expect(await scriptAction.run(unknown.ctx)).toEqual({
    kind: "fail",
    detail: 'script returned unknown outcome "nope" (use success, fail, revise, wait or retry)',
  });
  expect(unknown.facts).toEqual([]);
  const halt = scriptCtx({ kind: "json", value: { outcome: "halt" } });
  expect((await scriptAction.run(halt.ctx)).kind).toBe("fail");
  const text = scriptCtx({ kind: "text", text: "hello" });
  expect(await scriptAction.run(text.ctx)).toEqual({ kind: "success", detail: "hello" });
});

test("v1 script action sends the legacy envelope and manages the watch", async () => {
  const waiting = scriptCtx({ kind: "json", value: { outcome: "wait" } }, { run: "a.py", every: "5s" });
  expect((await scriptAction.run(waiting.ctx)).kind).toBe("wait");
  expect(waiting.watches).toEqual(["ensure:5s"]);
  expect(Object.keys(waiting.inputs[0] ?? {}).sort()).toEqual(["dir", "entering", "facts", "input", "quest", "step"]);
  const done = scriptCtx({ kind: "json", value: { outcome: "success" } });
  await scriptAction.run(done.ctx);
  expect(done.watches).toEqual(["drop"]);
});

test("protocol 2 script action sends the shared envelope, params and the protocol", async () => {
  const h = scriptCtx({ kind: "json", value: { outcome: "halt", detail: "stop" } }, { run: "a.py", protocol: 2, args: [] });
  expect(await scriptAction.run(h.ctx)).toEqual({ kind: "halt", detail: "stop" });
  expect(h.calls[0]).toMatchObject({ protocol: 2 });
  const input = h.inputs[0] ?? {};
  expect(Object.keys(input).sort()).toEqual(["dir", "entering", "facts", "input", "params", "quest", "step", "steps"]);
  expect(input["params"]).toEqual({ run: "a.py", protocol: 2, args: [] });
  expect(input["steps"]).toEqual({ prev: { n: 1 } });
  expect(h.watches).toEqual(["drop"]);
});

test("a script action without protocol keeps sending no protocol", async () => {
  const h = scriptCtx({ kind: "silent" });
  await scriptAction.run(h.ctx);
  expect(Object.keys(h.inputs[0] ?? {})).not.toContain("params");
});

test("script action options accept protocol 1 or 2 only", () => {
  expect(scriptAction.options.parse({ run: "a.py", protocol: 2 })).toHaveProperty("protocol", 2);
  expect(scriptAction.options.safeParse({ run: "a.py", protocol: 3 }).success).toBe(false);
});
