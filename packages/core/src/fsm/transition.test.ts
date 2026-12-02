import { describe, expect, it } from "bun:test";
import { ALLOWED_EVENTS, CONTENTION_RETRY_MS, forgetsChildren, isAllowed, transition } from "./transition.js";
import { plainCtx } from "./apply.js";
import { EVENT_TYPES, type Effect, type StepEvent, STEP_STATES, type StepState, type TransitionCtx } from "./types.js";

const NOW = 1_000_000;

const BASE: TransitionCtx = {
  ...plainCtx("build", NOW),
  retry: { attempts: 0, max: 2, delayMs: 30_000 },
  quota: { count: 0, max: 1, cooldownMin: 5 },
  resume: { count: 1 },
};

const RULED: TransitionCtx = { ...BASE, rules: { fail: true, revise: true, timeout: true } };
const SPENT_RETRY: TransitionCtx = { ...BASE, retry: { attempts: 2, max: 2, delayMs: 30_000 } };
const SPENT_QUOTA: TransitionCtx = { ...BASE, quota: { count: 1, max: 1, cooldownMin: 5 } };
const FOREVER: TransitionCtx = { ...BASE, quota: { count: 0, max: 1, cooldownMin: 0 } };
const EMITTING: TransitionCtx = { ...BASE, emit: "built" };

interface Case {
  name: string;
  from: StepState;
  event: StepEvent;
  to: StepState;
  effects: Effect["type"][];
  ctx?: TransitionCtx;
}

const done = (kind: "success" | "fail" | "revise" | "wait" | "halt", detail = "d"): StepEvent => ({ type: "outcome", kind, detail });
const error = (kind: "transient" | "contended" | "quota" | "needs_input" | "config" | "fatal"): StepEvent => ({
  type: "failure",
  error: { kind, message: "boom" },
});

function outcomes(from: "running" | "waiting"): Case[] {
  return [
    { name: "success", from, event: done("success"), to: "succeeded", effects: ["project", "clearCounters"] },
    {
      name: "success with emit",
      from,
      event: done("success"),
      to: "succeeded",
      effects: ["project", "clearCounters", "timeline"],
      ctx: EMITTING,
    },
    { name: "wait", from, event: done("wait"), to: "waiting", effects: ["project", "counter"] },
    { name: "halt", from, event: done("halt"), to: "needs_human", effects: ["project"] },
    { name: "fail without rule", from, event: done("fail"), to: "failed", effects: ["project", "block"] },
    { name: "fail with rule", from, event: done("fail"), to: "failed", effects: ["project", "route"], ctx: RULED },
    { name: "revise without rule", from, event: done("revise"), to: "failed", effects: ["project", "block"] },
    { name: "revise with rule", from, event: done("revise"), to: "failed", effects: ["project", "route"], ctx: RULED },
    {
      name: "timeout without rule",
      from,
      event: { type: "timeout", detail: "slow" },
      to: "failed",
      effects: ["project", "dropPoll", "timeline", "block"],
    },
    {
      name: "timeout with rule",
      from,
      event: { type: "timeout", detail: "slow" },
      to: "failed",
      effects: ["project", "dropPoll", "timeline", "route"],
      ctx: RULED,
    },
    { name: "suspend", from, event: { type: "suspend", detail: "paused by hand" }, to: "paused", effects: ["dropPoll", "project"] },
    {
      name: "quota error",
      from,
      event: error("quota"),
      to: "paused",
      effects: ["counter", "project", "setPause", "schedule", "pauseClock", "timeline", "notify"],
    },
    {
      name: "quota error without cooldown",
      from,
      event: error("quota"),
      to: "paused",
      effects: ["counter", "project", "setPause", "pauseClock", "timeline", "notify"],
      ctx: FOREVER,
    },
    { name: "quota budget spent", from, event: error("quota"), to: "failed", effects: ["project", "block"], ctx: SPENT_QUOTA },
    { name: "transient budget spent", from, event: error("transient"), to: "failed", effects: ["project", "block"], ctx: SPENT_RETRY },
    { name: "needs input", from, event: error("needs_input"), to: "needs_human", effects: ["project", "block"] },
    { name: "config error", from, event: error("config"), to: "failed", effects: ["project", "block"] },
    { name: "fatal error", from, event: error("fatal"), to: "failed", effects: ["project", "block"] },
  ];
}

const CASES: Case[] = [
  { name: "dependencies met", from: "pending", event: { type: "ready" }, to: "ready", effects: [] },
  { name: "start", from: "ready", event: { type: "start" }, to: "running", effects: ["project"] },
  ...outcomes("running"),
  ...outcomes("waiting"),
  {
    name: "transient error enters retry_wait",
    from: "running",
    event: error("transient"),
    to: "retry_wait",
    effects: ["counter", "project", "setPause", "schedule", "timeline"],
  },
  {
    name: "transient error keeps a waiting step waiting",
    from: "waiting",
    event: error("transient"),
    to: "waiting",
    effects: ["counter", "timeline", "project"],
  },
  {
    name: "contention queues a running step without touching the retry budget",
    from: "running",
    event: error("contended"),
    to: "retry_wait",
    effects: ["project", "setPause", "schedule"],
    ctx: SPENT_RETRY,
  },
  { name: "contention keeps a waiting step waiting", from: "waiting", event: error("contended"), to: "waiting", effects: ["project"] },
  { name: "interrupted by a restart", from: "running", event: { type: "interrupted" }, to: "running", effects: ["counter"] },
  { name: "cancelled", from: "running", event: { type: "cancel", reason: "stopped" }, to: "cancelled", effects: ["project"] },
  { name: "cancel waiting", from: "waiting", event: { type: "cancel", reason: "stopped" }, to: "cancelled", effects: ["project"] },
  { name: "retry timer", from: "retry_wait", event: { type: "timer" }, to: "ready", effects: ["project"] },
  { name: "event matched", from: "waiting", event: { type: "matched" }, to: "ready", effects: ["project"] },
  { name: "resume after a pause", from: "paused", event: { type: "resume" }, to: "ready", effects: ["project"] },
  {
    name: "decision approves a waiting step",
    from: "waiting",
    event: { type: "decided", verdict: "success", detail: "approved" },
    to: "succeeded",
    effects: ["project"],
  },
  {
    name: "decision revises a waiting step",
    from: "waiting",
    event: { type: "decided", verdict: "revise", detail: "more" },
    to: "failed",
    effects: ["project", "block"],
  },
  {
    name: "decision revises through a rule",
    from: "waiting",
    event: { type: "decided", verdict: "revise", detail: "more" },
    to: "failed",
    effects: ["project", "route"],
    ctx: RULED,
  },
  {
    name: "decision reruns from a waiting step",
    from: "waiting",
    event: { type: "decided", verdict: "rerun", detail: "" },
    to: "ready",
    effects: ["project", "rerun"],
  },
  {
    name: "decision approves a blocked step",
    from: "needs_human",
    event: { type: "decided", verdict: "success", detail: "ok" },
    to: "succeeded",
    effects: ["project"],
  },
  {
    name: "decision revises a blocked step",
    from: "needs_human",
    event: { type: "decided", verdict: "revise", detail: "more" },
    to: "failed",
    effects: ["project", "block"],
  },
  {
    name: "decision reruns from a blocked step",
    from: "needs_human",
    event: { type: "decided", verdict: "rerun", detail: "" },
    to: "ready",
    effects: ["project", "rerun"],
  },
  ...STEP_STATES.flatMap((from): Case[] => [
    { name: "reset", from, event: { type: "reset", cause: "loop" }, to: "pending", effects: ["project"] },
    { name: "release", from, event: { type: "release" }, to: from, effects: ["dropPoll", "clearCounters"] },
    { name: "skip", from, event: { type: "skip", reason: "not needed" }, to: "skipped", effects: ["project"] },
    { name: "assume", from, event: { type: "assume" }, to: "succeeded", effects: ["project"] },
  ]),
];

describe("transition table", () => {
  it.each(CASES.map((c) => [`${c.from} + ${c.event.type}: ${c.name}`, c] as const))("%s", (_label, c) => {
    const result = transition(c.from, c.event, c.ctx ?? BASE);
    if (!result.ok) throw new Error(result.reason);
    expect(result.state).toBe(c.to);
    expect(result.effects.map((e) => e.type)).toEqual(c.effects);
  });

  it("covers every allowed (state, event) pair and rejects the rest", () => {
    const covered = new Set(CASES.map((c) => `${c.from}|${c.event.type}`));
    for (const state of STEP_STATES) {
      for (const type of EVENT_TYPES) {
        const key = `${state}|${type}`;
        if (isAllowed(state, type)) expect({ key, covered: covered.has(key) }).toEqual({ key, covered: true });
        else expect({ key, covered: covered.has(key) }).toEqual({ key, covered: false });
      }
    }
  });

  it("refuses an event that the state does not take", () => {
    const result = transition("succeeded", { type: "start" }, BASE);
    expect(result).toEqual({ ok: false, reason: "start is not allowed while a step is succeeded" });
  });

  it("does not leave a terminal state without administrative events", () => {
    for (const state of ["succeeded", "failed", "skipped", "cancelled"] as const) {
      expect(ALLOWED_EVENTS[state]).toEqual(["reset", "release", "skip", "assume"]);
    }
  });
});

describe("transition effects", () => {
  const effects = (from: StepState, event: StepEvent, ctx: TransitionCtx = BASE): Effect[] => {
    const result = transition(from, event, ctx);
    if (!result.ok) throw new Error(result.reason);
    return result.effects;
  };

  it("projects the legacy status and detail of each outcome", () => {
    expect(effects("running", done("success", "all good"))[0]).toEqual({ type: "project", status: "success", detail: "all good" });
    expect(effects("running", done("wait", "later"))[0]).toEqual({ type: "project", status: "wait", detail: "later" });
    expect(effects("running", done("halt", "stuck"))[0]).toEqual({ type: "project", status: "halted", detail: "stuck" });
    expect(effects("running", done("fail", "red"))[0]).toEqual({ type: "project", status: "fail", detail: "red" });
    expect(effects("running", done("revise", "more"))[0]).toEqual({ type: "project", status: "changes", detail: "more" });
    expect(effects("running", { type: "timeout", detail: "slow" })[0]).toEqual({ type: "project", status: "timeout", detail: "slow" });
  });

  it("emits the configured timeline event with the step detail on success", () => {
    expect(effects("running", done("success", "built it"), EMITTING)).toContainEqual({
      type: "timeline",
      kind: "built",
      detail: "built it",
    });
  });

  it("blocks with the legacy wording when no loop rule exists", () => {
    expect(effects("running", done("fail", "boom"))[1]).toEqual({ type: "block", reason: "build fail: boom" });
    expect(effects("running", done("revise", "more"))[1]).toEqual({ type: "block", reason: "build changes: more" });
    expect(effects("running", { type: "timeout", detail: "slow" })[3]).toEqual({ type: "block", reason: "build timed out: slow" });
  });

  it("routes through the rule with the untruncated detail", () => {
    const long = `${"x".repeat(11000)}THE-TAIL`;
    expect(effects("running", done("fail", long), RULED)[1]).toEqual({ type: "route", outcome: "fail", detail: long });
    expect(effects("running", done("fail", long), RULED)[0]).toEqual({ type: "project", status: "fail", detail: long });
  });

  it("schedules a retry with the backoff delay as a pause", () => {
    const list = effects("running", error("transient"));
    expect(list[0]).toEqual({ type: "counter", kind: "retry", value: 1 });
    expect(list[1]).toEqual({ type: "project", status: "pending", detail: "retry 1/2 in 30s: boom" });
    expect(list[2]).toEqual({
      type: "setPause",
      pause: { reason: "retry", step: "build", detail: "boom", until: NOW + 30_000, at: NOW },
    });
    expect(list[3]).toEqual({ type: "schedule", kind: "quest.timer", runAt: NOW + 30_000 });
    expect(list[4]).toEqual({ type: "timeline", kind: "retry", detail: "build: transient error, retry 1/2 in 30s: boom" });
  });

  it("queues a contended step for a short durable timer without a retry count, log row or timeline event", () => {
    expect(effects("running", error("contended"), SPENT_RETRY)).toEqual([
      { type: "project", status: "pending", detail: "queued: boom" },
      {
        type: "setPause",
        pause: { reason: "retry", step: "build", detail: "boom", until: NOW + CONTENTION_RETRY_MS, at: NOW, queued: true },
      },
      { type: "schedule", kind: "quest.timer", runAt: NOW + CONTENTION_RETRY_MS },
    ]);
    expect(CONTENTION_RETRY_MS).toBeLessThanOrEqual(5_000);
  });

  it("keeps waiting steps waiting while counting the retry", () => {
    const list = effects("waiting", error("transient"));
    expect(list).toEqual([
      { type: "counter", kind: "retry", value: 1 },
      { type: "timeline", kind: "retry", detail: "build: transient error while waiting (1/2): boom" },
      { type: "project", status: "wait", detail: "retrying: boom" },
    ]);
  });

  it("gives up when the retry budget is spent", () => {
    expect(effects("running", error("transient"), SPENT_RETRY)).toEqual([
      { type: "project", status: "fail", detail: "boom (gave up after 2 retries)" },
      { type: "block", reason: "build: transient error persisted, gave up after 2 retries: boom" },
    ]);
  });

  it("pauses on quota until the cooldown passes, or until resumed by hand", () => {
    const timed = effects("running", error("quota"));
    expect(timed[2]).toEqual({
      type: "setPause",
      pause: { reason: "quota", step: "build", detail: "boom", until: NOW + 300_000, at: NOW },
    });
    expect(timed[3]).toEqual({ type: "schedule", kind: "quest.timer", runAt: NOW + 300_000 });
    expect(timed[6]).toMatchObject({ type: "notify", actions: ["retry", "stop"] });
    const forever = effects("running", error("quota"), FOREVER);
    expect(forever[2]).toMatchObject({ type: "setPause", pause: { until: null } });
    expect(forever[4]).toEqual({
      type: "timeline",
      kind: "paused",
      detail: "build: quota, credit or auth error; paused until you resume it: boom",
    });
  });

  it("gives up on quota when the pauses run out", () => {
    expect(effects("running", error("quota"), SPENT_QUOTA)).toEqual([
      { type: "project", status: "fail", detail: "boom" },
      { type: "block", reason: "build: quota or credit error persists after 1 pauses: boom" },
    ]);
  });

  it("blocks config and fatal errors with their message", () => {
    expect(effects("running", error("config"))[1]).toEqual({ type: "block", reason: "error: boom" });
    expect(effects("running", error("fatal"))[1]).toEqual({ type: "block", reason: "error: boom" });
  });

  it("records the skip reason and the assumed detail", () => {
    expect(effects("pending", { type: "skip", reason: "not needed" })).toEqual([
      { type: "project", status: "success", detail: "skipped: not needed" },
    ]);
    expect(effects("pending", { type: "assume" })).toEqual([{ type: "project", status: "success", detail: "assumed" }]);
  });

  it("counts the interrupted resume on top of the recorded ones", () => {
    expect(effects("running", { type: "interrupted" })).toEqual([{ type: "counter", kind: "resume", value: 2 }]);
  });

  it("flags a rerun decision for the whole quest", () => {
    expect(effects("waiting", { type: "decided", verdict: "rerun", detail: "" })).toEqual([
      { type: "project", status: "pending", detail: null },
      { type: "rerun", on: true },
    ]);
  });
});

describe("forgetsChildren", () => {
  it("is true when a step fails, is cancelled or is redone, false when it only waits, resumes or succeeds", () => {
    expect(forgetsChildren("running", { type: "cancel", reason: "x" }, "cancelled")).toBe(true);
    expect(forgetsChildren("waiting", { type: "timeout", detail: "x" }, "failed")).toBe(true);
    expect(forgetsChildren("succeeded", { type: "reset", cause: "loop" }, "pending")).toBe(true);
    expect(forgetsChildren("failed", { type: "reset", cause: "resume" }, "pending")).toBe(true);
    expect(forgetsChildren("running", { type: "reset", cause: "resume" }, "pending")).toBe(false);
    expect(forgetsChildren("running", { type: "outcome", kind: "wait", detail: "" }, "waiting")).toBe(false);
    expect(forgetsChildren("running", { type: "outcome", kind: "success", detail: "" }, "succeeded")).toBe(false);
  });
});
