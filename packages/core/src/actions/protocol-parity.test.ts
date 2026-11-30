import { expect, test } from "bun:test";
import { type ActionDefinition, type StepContext, caps } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { kernel } from "../exec/kernel-cap.js";
import { manifestAction } from "./manifests.js";
import { scriptAction } from "./script.js";

function run(action: ActionDefinition, options: Record<string, unknown>, out: ScriptOutput) {
  const effects: string[] = [];
  const calls: Array<{ protocol?: number; input: Record<string, unknown> }> = [];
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
    input: { prompt: "again" },
    entering: true,
    facts: { get: () => undefined, all: () => ({ k: 1 }) },
    steps: { prev: { n: 1 } },
    signal: new AbortController().signal,
    use: <I>(cap: { id: string }): I => {
      if (cap.id === caps.scripts.id) {
        return {
          run: async (call: { protocol?: number; input: Record<string, unknown> }) => {
            calls.push(call);
            return out;
          },
        } as I;
      }
      if (cap.id === caps.facts.id)
        return { set: (key: string) => effects.push(`set:${key}`), remove: (key: string) => effects.push(`remove:${key}`) } as I;
      if (cap.id === caps.events.id) return { emit: (name: string) => effects.push(`emit:${name}`) } as I;
      if (cap.id === caps.channels.id) return { send: async (m: { text: string }) => void effects.push(`send:${m.text}`) } as I;
      if (cap.id === kernel.id) {
        return {
          questFields: () => ({}),
          switchRepo: async (path: string) => void effects.push(`repo:${path}`),
          watches: { ensure: (r: { every: string }) => effects.push(`ensure:${r.every}`), drop: () => effects.push("drop") },
        } as I;
      }
      throw new Error(cap.id);
    },
  };
  return { result: action.run(ctx), effects, calls };
}

const manifest = manifestAction({
  id: "demo.echo",
  with: { type: "object" },
  outputs: { type: "object" },
  run: "echo.py",
  protocol: 2,
  requires: ["facts", "events", "channels", "kernel"],
});

const outputs: ScriptOutput[] = [
  {
    kind: "json",
    value: {
      outcome: "success",
      detail: "ok",
      outputs: { a: 1 },
      facts: { f: 1, g: null },
      events: [{ name: "e" }],
      notify: "n",
      repo: "/r",
    },
  },
  { kind: "json", value: { outcome: "halt", detail: "stop" } },
  { kind: "json", value: { outcome: "revise", detail: "again", outputs: { x: 1 } } },
  { kind: "json", value: { outcome: "retry", detail: "later" } },
  { kind: "json", value: { outcome: "wait", detail: "w", every: "30s" } },
  { kind: "json", value: { outcome: "nope" } },
  { kind: "failed", detail: "t", timedOut: true },
  { kind: "failed", detail: "t", transient: true },
  { kind: "failed", detail: "exit 1: boom" },
  { kind: "text", text: "plain" },
  { kind: "silent" },
];

test("the script action and a manifest on protocol 2 agree on results, effects and envelope", async () => {
  for (const out of outputs) {
    const viaScript = run(scriptAction, { run: "echo.py", protocol: 2, args: [], every: "30s" }, out);
    const viaManifest = run(manifest, { text: "hi" }, out);
    const a = await viaScript.result;
    const b = await viaManifest.result;
    expect(b).toEqual(a.kind === "success" && a.outputs === undefined ? { ...a, outputs: {} } : a);
    expect(viaManifest.effects).toEqual(viaScript.effects);
    expect(viaManifest.calls[0]?.protocol).toBe(2);
    expect(viaScript.calls[0]?.protocol).toBe(2);
    const { params: scriptParams, ...scriptEnvelope } = viaScript.calls[0]?.input ?? {};
    const { params: manifestParams, ...manifestEnvelope } = viaManifest.calls[0]?.input ?? {};
    expect(manifestEnvelope).toEqual(scriptEnvelope);
    expect(scriptParams).toMatchObject({ run: "echo.py" });
    expect(manifestParams).toEqual({ text: "hi" });
  }
});
