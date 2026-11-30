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
          run: async (call: { input: Record<string, unknown> }) => {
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
  return { ctx, inputs, watches, facts };
}

test("script action rejects unknown outcomes, accepts halt and treats text as success", async () => {
  const unknown = scriptCtx({ kind: "json", value: { outcome: "nope", facts: { a: 1 } } });
  expect((await scriptAction.run(unknown.ctx)).kind).toBe("fail");
  expect(unknown.facts).toEqual([]);
  const halt = scriptCtx({ kind: "json", value: { outcome: "halt" } });
  expect((await scriptAction.run(halt.ctx)).kind).toBe("halt");
  const text = scriptCtx({ kind: "text", text: "hello" });
  expect(await scriptAction.run(text.ctx)).toEqual({ kind: "success", detail: "hello" });
});

test("script action manages the watch", async () => {
  const waiting = scriptCtx({ kind: "json", value: { outcome: "wait" } }, { run: "a.py", every: "5s" });
  expect((await scriptAction.run(waiting.ctx)).kind).toBe("wait");
  expect(waiting.watches).toEqual(["ensure:5s"]);
  const done = scriptCtx({ kind: "json", value: { outcome: "success" } });
  await scriptAction.run(done.ctx);
  expect(done.watches).toEqual(["drop"]);
});

test("script action sends the shared envelope with params", async () => {
  const h = scriptCtx({ kind: "json", value: { outcome: "halt", detail: "stop" } }, { run: "a.py", args: [] });
  expect(await scriptAction.run(h.ctx)).toEqual({ kind: "halt", detail: "stop" });
  const input = h.inputs[0] ?? {};
  expect(Object.keys(input).sort()).toEqual(["dir", "entering", "facts", "input", "params", "quest", "step", "steps"]);
  expect(input["params"]).toEqual({ run: "a.py", args: [] });
  expect(input["steps"]).toEqual({ prev: { n: 1 } });
  expect(h.watches).toEqual(["drop"]);
});

test("script action options reject a protocol key", () => {
  expect(scriptAction.options.safeParse({ run: "a.py", protocol: 2 }).success).toBe(false);
});
