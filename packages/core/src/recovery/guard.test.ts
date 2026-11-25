import { describe, expect, it } from "bun:test";
import { outcome } from "@arise/sdk";
import type { StepResult } from "../fsm/types.js";
import { ConfigError } from "../fsm/errors.js";
import { GuardSet, guardedRun } from "./guard.js";
import { setup } from "./test-support.js";

describe("GuardSet", () => {
  it("forces every registered guard of a quest and reports how many", () => {
    const guards = new GuardSet();
    const reasons: string[] = [];
    const offA = guards.add("q", (r) => reasons.push(`a:${r}`));
    guards.add("q", (r) => reasons.push(`b:${r}`));
    expect(guards.active("q")).toBe(true);
    expect(guards.active("other")).toBe(false);
    expect(guards.force("q", "stop")).toBe(2);
    expect(reasons).toEqual(["a:stop", "b:stop"]);
    offA();
    expect(guards.force("q", "again")).toBe(1);
    expect(guards.force("missing", "x")).toBe(0);
  });

  it("forgets a quest once its last guard is removed", () => {
    const guards = new GuardSet();
    const off = guards.add("q", () => undefined);
    off();
    expect(guards.active("q")).toBe(false);
  });
});

async function rig(stepYaml: string) {
  const t = setup({ pipelineYaml: `steps:\n  - ${stepYaml.replaceAll("\n", "\n    ")}\n`, agents: {} });
  await t.dispatcher.idle();
  const deps = t.pipeline.engineDeps;
  const ops = { runOf: (id: string) => deps.runs.of(t.questId, id) };
  const step = t.pipeline.definition(t.questId).steps[0];
  if (step === undefined) throw new Error("no step");
  const guards = new GuardSet();
  const aborted: string[] = [];
  t.runtime.abort = async (id) => {
    aborted.push(id);
  };
  t.store.agentSessions.bind("sess-1", t.runtime.id, t.questId);
  t.store.agentSessions.bind("sess-9", t.runtime.id, t.questId);
  const guarded = (run: () => Promise<StepResult>) => guardedRun({ d: deps, questId: t.questId, step, guards, tickMs: 5, run });
  return { t, ops, step, guards, aborted, guarded };
}

const SHELL = "id: s\nuses: script\nwith:\n  shell: x\ntimeout: 30ms";
const never = (): Promise<StepResult> => new Promise(() => undefined);

describe("guardedRun", () => {
  it("passes through the outcome of a step that finishes", async () => {
    const { guarded } = await rig("id: s\nuses: script\nwith:\n  shell: x");
    expect(await guarded(async () => outcome("success", "fine"))).toEqual(outcome("success", "fine"));
  });

  it("maps thrown errors to typed step errors", async () => {
    const { guarded } = await rig("id: s\nuses: script\nwith:\n  shell: x");
    expect(await guarded(() => Promise.reject(new Error("read ECONNRESET")))).toEqual({
      kind: "error",
      error: { kind: "transient", message: "read ECONNRESET" },
    });
    expect(await guarded(() => Promise.reject(new Error("insufficient_quota")))).toEqual({
      kind: "error",
      error: { kind: "quota", message: "insufficient_quota" },
    });
    expect(await guarded(() => Promise.reject(new ConfigError("unknown agent x")))).toEqual({
      kind: "error",
      error: { kind: "config", message: "unknown agent x" },
    });
  });

  it("types permanent errors as fatal", async () => {
    const { guarded } = await rig("id: s\nuses: script\nwith:\n  shell: x");
    expect(await guarded(() => Promise.reject(new Error("bad syntax")))).toEqual({
      kind: "error",
      error: { kind: "fatal", message: "bad syntax" },
    });
  });

  it("times out a step that runs too long and aborts its sessions", async () => {
    const { ops, step, aborted, guarded } = await rig(SHELL);
    const out = await guarded(() => {
      ops.runOf(step.id).sessions.add("sess-9");
      return never();
    });
    expect(out).toMatchObject({ kind: "timeout", detail: expect.stringContaining("exceeded its") });
    expect(aborted).toEqual(["sess-9"]);
  });

  it("turns a forced interrupt into a timeout with its reason", async () => {
    const { t, guards, guarded } = await rig("id: s\nuses: script\nwith:\n  shell: x");
    const pending = guarded(never);
    expect(guards.force(t.questId, "interrupted by hand")).toBe(1);
    expect(await pending).toEqual(outcome("timeout", "interrupted by hand"));
    expect(guards.active(t.questId)).toBe(false);
  });

  it("flags an agent with no activity once the idle window passes", async () => {
    const { t, ops, step, aborted, guarded } = await rig("id: s\nuses: script\nwith:\n  shell: x\ntimeout: 0m\nidle: 30ms");
    t.runtime.activityAt = () => Date.now() - 60_000;
    const out = await guarded(() => {
      ops.runOf(step.id).sessions.add("sess-1");
      return never();
    });
    expect(out).toMatchObject({ kind: "timeout", detail: expect.stringContaining("no agent activity") });
    expect(aborted).toEqual(["sess-1"]);
  });

  it("blocks the quest and halts when the quest time limit is reached", async () => {
    const { t, guarded } = await rig("id: s\nuses: script\nwith:\n  shell: x\ntimeout: 0m");
    t.store.quests.patch(t.questId, { started_at: Date.now() - 24 * 60 * 60_000 * 30 });
    const out = await guarded(never);
    expect(out.kind).toBe("halt");
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("quest time limit reached");
  });
});
