import { expect, test } from "bun:test";
import { type OutcomeKind, caps } from "@arise/sdk/plugin";
import { kernel } from "../exec/kernel-cap.js";
import { applyScriptResult, failedOutcome, missingGrants, parseOutcome } from "./result.js";

const KINDS: readonly OutcomeKind[] = ["success", "fail", "revise", "wait", "retry"];

function harness(options: { switchFails?: boolean; emitFails?: boolean } = {}) {
  const calls: string[] = [];
  const ctx = {
    use: <I>(cap: { id: string }): I => {
      if (cap.id === caps.facts.id) {
        return {
          set: (key: string) => calls.push(`set:${key}`),
          remove: (key: string) => calls.push(`remove:${key}`),
        } as I;
      }
      if (cap.id === caps.events.id) {
        return {
          emit: (name: string) => {
            if (options.emitFails === true) throw new Error(`rejected ${name}`);
            calls.push(`emit:${name}`);
          },
        } as I;
      }
      if (cap.id === caps.channels.id) return { send: async (m: { text: string }) => void calls.push(`send:${m.text}`) } as I;
      if (cap.id === kernel.id) {
        return {
          switchRepo: async (path: string) => {
            if (options.switchFails === true) throw new Error("nope");
            calls.push(`repo:${path}`);
          },
        } as I;
      }
      throw new Error(cap.id);
    },
  };
  return { ctx, calls };
}

test("parseOutcome accepts only listed kinds", () => {
  expect(parseOutcome("wait", KINDS)).toBe("wait");
  expect(parseOutcome("halt", KINDS)).toBeUndefined();
  expect(parseOutcome("halt", [...KINDS, "halt"])).toBe("halt");
});

test("each listed outcome is returned and defaults to success", async () => {
  for (const kind of KINDS) {
    const { ctx } = harness();
    expect(await applyScriptResult(ctx, { outcome: kind, detail: "d" }, { kinds: KINDS })).toEqual({ kind, detail: "d" });
  }
  const { ctx } = harness();
  expect(await applyScriptResult(ctx, {}, { kinds: KINDS })).toEqual({ kind: "success", detail: "" });
});

test("unknown outcome fails with the allowed list before any side effect", async () => {
  const { ctx, calls } = harness();
  const result = await applyScriptResult(ctx, { outcome: "halt", facts: { a: 1 } }, { kinds: KINDS });
  expect(result).toEqual({ kind: "fail", detail: 'script returned unknown outcome "halt" (use success, fail, revise, wait or retry)' });
  expect(calls).toEqual([]);
});

test("applies facts, repo, events and notify in order and returns outputs", async () => {
  const { ctx, calls } = harness();
  const result = await applyScriptResult(
    ctx,
    {
      facts: { a: 1, b: null },
      repo: " /r ",
      events: [{ name: "e1" }],
      notify: "hi",
      outputs: { x: 1 },
      detail: "ok",
    },
    { kinds: KINDS },
  );
  expect(result).toEqual({ kind: "success", detail: "ok", outputs: { x: 1 } });
  expect(calls).toEqual(["set:a", "remove:b", "repo:/r", "emit:e1", "send:hi"]);
});

test("rejected events are folded into the detail", async () => {
  const { ctx } = harness({ emitFails: true });
  const result = await applyScriptResult(ctx, { events: [{ name: "e1" }], detail: "ok" }, { kinds: KINDS });
  expect(result).toEqual({ kind: "success", detail: "ok\nevents rejected: rejected e1" });
});

test("a failed repo switch fails the step", async () => {
  const { ctx, calls } = harness({ switchFails: true });
  const result = await applyScriptResult(ctx, { repo: "/r", events: [{ name: "e1" }] }, { kinds: KINDS });
  expect(result).toEqual({ kind: "fail", detail: "cannot switch repository: nope" });
  expect(calls).toEqual([]);
});

test("missing grants fail before any side effect, one capability at a time", async () => {
  const full = { facts: { a: 1 }, events: [{ name: "e" }], notify: "n", repo: "/r" };
  const cases: Array<[string, string]> = [
    ["facts", caps.facts.id],
    ["events", caps.events.id],
    ["notify", caps.channels.id],
    ["repo", kernel.id],
  ];
  for (const [field, cap] of cases) {
    const granted = new Set([caps.facts.id, caps.events.id, caps.channels.id, kernel.id]);
    granted.delete(cap);
    const { ctx, calls } = harness();
    const result = await applyScriptResult(ctx, full, { kinds: KINDS, granted });
    expect(result.kind).toBe("fail");
    expect(result.detail).toContain(`${field} (requires ${cap})`);
    expect(calls).toEqual([]);
  }
});

test("granted capabilities pass and unused ones are not required", async () => {
  const { ctx, calls } = harness();
  const result = await applyScriptResult(ctx, { facts: { a: 1 } }, { kinds: KINDS, granted: new Set([caps.facts.id]) });
  expect(result.kind).toBe("success");
  expect(calls).toEqual(["set:a"]);
  expect(missingGrants({ facts: {}, events: [], notify: " ", repo: "" }, new Set())).toEqual([]);
});

test("failedOutcome maps timeout, transient, quota and plain failures", () => {
  expect(failedOutcome({ kind: "failed", detail: "t", timedOut: true }).kind).toBe("timeout");
  expect(failedOutcome({ kind: "failed", detail: "t", transient: true }).kind).toBe("retry");
  expect(failedOutcome({ kind: "failed", detail: "exit 1: boom" }).kind).toBe("fail");
});

test("a result without facts or events needs neither capability", async () => {
  const ctx = {
    use: <I>(cap: { id: string }): I => {
      throw new Error(cap.id);
    },
  };
  expect(await applyScriptResult(ctx, { outcome: "success", detail: "ok" }, { kinds: KINDS })).toEqual({ kind: "success", detail: "ok" });
});
