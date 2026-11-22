import type { PauseInfo } from "../recovery/policy.js";
import {
  DETAIL_MAX,
  type Effect,
  type EventType,
  type LoopOutcome,
  type ResetCause,
  type StepEvent,
  type StepState,
  type TransitionCtx,
  type TransitionResult,
} from "./types.js";

const ADMIN: readonly EventType[] = ["reset", "release", "skip", "assume"];

export const ALLOWED_EVENTS: Record<StepState, readonly EventType[]> = {
  pending: ["ready", ...ADMIN],
  ready: ["start", ...ADMIN],
  running: ["outcome", "failure", "timeout", "suspend", "interrupted", "cancel", ...ADMIN],
  succeeded: ADMIN,
  failed: ADMIN,
  retry_wait: ["timer", ...ADMIN],
  paused: ["resume", ...ADMIN],
  waiting: ["outcome", "failure", "timeout", "suspend", "decided", "matched", "cancel", ...ADMIN],
  needs_human: ["decided", ...ADMIN],
  skipped: ADMIN,
  cancelled: ADMIN,
};

interface Next {
  state: StepState;
  effects: Effect[];
}

export const CONTENTION_RETRY_MS = 1_000;

const clip = (text: string): string => text.slice(0, DETAIL_MAX);

const seconds = (ms: number): string => `${String(Math.round(ms / 1000))}s`;

function exit(outcome: LoopOutcome, ctx: TransitionCtx, detail: string): Effect {
  if (ctx.rules[outcome]) return { type: "route", outcome, detail };
  const label = { fail: "fail", revise: "changes", timeout: "timed out" }[outcome];
  return { type: "block", reason: `${ctx.stepId} ${label}: ${clip(detail).slice(0, 500)}` };
}

function outcomeOf(event: Extract<StepEvent, { type: "outcome" }>, ctx: TransitionCtx): Next {
  const detail = clip(event.detail);
  switch (event.kind) {
    case "success":
      return {
        state: "succeeded",
        effects: [
          { type: "project", status: "success", detail },
          { type: "clearCounters" },
          ...(ctx.emit === undefined ? [] : [{ type: "timeline", kind: ctx.emit, detail } satisfies Effect]),
        ],
      };
    case "wait":
      return {
        state: event.needsHuman === true ? "needs_human" : "waiting",
        effects: [
          { type: "project", status: "wait", detail },
          { type: "counter", kind: "retry", value: 0 },
        ],
      };
    case "halt":
      return { state: "needs_human", effects: [{ type: "project", status: "halted", detail }] };
    case "fail":
      return { state: "failed", effects: [{ type: "project", status: "fail", detail }, exit("fail", ctx, event.detail)] };
    case "revise":
      return { state: "failed", effects: [{ type: "project", status: "changes", detail }, exit("revise", ctx, event.detail)] };
  }
}

function transient(state: StepState, message: string, ctx: TransitionCtx): Next {
  const { attempts, max, delayMs } = ctx.retry;
  const n = attempts + 1;
  const tag = `${String(n)}/${String(max)}`;
  if (n > max) {
    return {
      state: "failed",
      effects: [
        { type: "project", status: "fail", detail: clip(`${message} (gave up after ${String(max)} retries)`) },
        {
          type: "block",
          reason: `${ctx.stepId}: transient error persisted, gave up after ${String(max)} retries: ${message.slice(0, 400)}`,
        },
      ],
    };
  }
  if (state === "waiting") {
    return {
      state: "waiting",
      effects: [
        { type: "counter", kind: "retry", value: n },
        { type: "timeline", kind: "retry", detail: `${ctx.stepId}: transient error while waiting (${tag}): ${message.slice(0, 300)}` },
        { type: "project", status: "wait", detail: clip(`retrying: ${message}`) },
      ],
    };
  }
  const pause: PauseInfo = { reason: "retry", step: ctx.stepId, detail: message.slice(0, 500), until: ctx.now + delayMs, at: ctx.now };
  return {
    state: "retry_wait",
    effects: [
      { type: "counter", kind: "retry", value: n },
      { type: "project", status: "pending", detail: clip(`retry ${tag} in ${seconds(delayMs)}: ${message}`) },
      { type: "setPause", pause },
      { type: "schedule", kind: "quest.timer", runAt: pause.until ?? ctx.now + delayMs },
      {
        type: "timeline",
        kind: "retry",
        detail: `${ctx.stepId}: transient error, retry ${tag} in ${seconds(delayMs)}: ${message.slice(0, 300)}`,
      },
    ],
  };
}

function contended(state: StepState, message: string, ctx: TransitionCtx): Next {
  if (state === "waiting") return { state: "waiting", effects: [{ type: "project", status: "wait", detail: clip(`queued: ${message}`) }] };
  const until = ctx.now + CONTENTION_RETRY_MS;
  const pause: PauseInfo = { reason: "retry", step: ctx.stepId, detail: message.slice(0, 500), until, at: ctx.now, queued: true };
  return {
    state: "retry_wait",
    effects: [
      { type: "project", status: "pending", detail: clip(`queued: ${message}`) },
      { type: "setPause", pause },
      { type: "schedule", kind: "quest.timer", runAt: until },
    ],
  };
}

function quota(message: string, ctx: TransitionCtx): Next {
  const { count, max, cooldownMin } = ctx.quota;
  const n = count + 1;
  if (n > max) {
    return {
      state: "failed",
      effects: [
        { type: "project", status: "fail", detail: clip(message) },
        { type: "block", reason: `${ctx.stepId}: quota or credit error persists after ${String(max)} pauses: ${message.slice(0, 400)}` },
      ],
    };
  }
  const until = cooldownMin > 0 ? ctx.now + cooldownMin * 60_000 : null;
  const pause: PauseInfo = { reason: "quota", step: ctx.stepId, detail: message.slice(0, 500), until, at: ctx.now };
  const when = until === null ? "until you resume it" : `until ${new Date(until).toISOString()}`;
  return {
    state: "paused",
    effects: [
      { type: "counter", kind: "quota", value: n },
      { type: "project", status: "pending", detail: clip(`paused (quota): ${message}`) },
      { type: "setPause", pause },
      ...(until === null ? [] : [{ type: "schedule", kind: "quest.timer", runAt: until } satisfies Effect]),
      { type: "pauseClock" },
      { type: "timeline", kind: "paused", detail: `${ctx.stepId}: quota, credit or auth error; paused ${when}: ${message.slice(0, 300)}` },
      {
        type: "notify",
        text: `Quest paused (quota): ${ctx.stepId}: ${message.slice(0, 300)}. Paused ${when}.`,
        actions: ["retry", "stop"],
      },
    ],
  };
}

function failureOf(state: StepState, event: Extract<StepEvent, { type: "failure" }>, ctx: TransitionCtx): Next {
  const { message } = event.error;
  switch (event.error.kind) {
    case "transient":
      return transient(state, message, ctx);
    case "contended":
      return contended(state, message, ctx);
    case "quota":
      return quota(message, ctx);
    case "needs_input":
      return {
        state: "needs_human",
        effects: [
          { type: "project", status: "halted", detail: clip(message) },
          { type: "block", reason: message },
        ],
      };
    case "config":
    case "fatal":
      return {
        state: "failed",
        effects: [
          { type: "project", status: "fail", detail: clip(message) },
          { type: "block", reason: `error: ${message}` },
        ],
      };
  }
}

function decidedOf(event: Extract<StepEvent, { type: "decided" }>, ctx: TransitionCtx): Next {
  switch (event.verdict) {
    case "success":
      return { state: "succeeded", effects: [{ type: "project", status: "success", detail: clip(event.detail) }] };
    case "revise":
      return {
        state: "failed",
        effects: [{ type: "project", status: "changes", detail: clip(event.detail) }, exit("revise", ctx, event.detail)],
      };
    case "fail":
      return {
        state: "failed",
        effects: [{ type: "project", status: "fail", detail: clip(event.detail) }, exit("fail", ctx, event.detail)],
      };
    case "rerun":
      return { state: "ready", effects: [{ type: "rerun", on: true }] };
  }
}

function next(state: StepState, event: StepEvent, ctx: TransitionCtx): Next {
  switch (event.type) {
    case "ready":
      return { state: "ready", effects: [] };
    case "start":
      return { state: "running", effects: [{ type: "project", status: "running", detail: null }] };
    case "outcome":
      return outcomeOf(event, ctx);
    case "failure":
      return failureOf(state, event, ctx);
    case "timeout":
      return {
        state: "failed",
        effects: [
          { type: "project", status: "timeout", detail: clip(event.detail) },
          { type: "dropPoll" },
          { type: "timeline", kind: "timeout", detail: `${ctx.stepId}: ${clip(event.detail).slice(0, 300)}` },
          exit("timeout", ctx, event.detail),
        ],
      };
    case "suspend":
      return { state: "paused", effects: [{ type: "dropPoll" }, { type: "project", status: "pending", detail: clip(event.detail) }] };
    case "timer":
    case "resume":
    case "matched":
      return { state: "ready", effects: [{ type: "project", status: "pending", detail: null }] };
    case "decided":
      return decidedOf(event, ctx);
    case "reset":
      return { state: "pending", effects: [{ type: "project", status: "pending", detail: null }] };
    case "release":
      return { state, effects: [{ type: "dropPoll" }, { type: "clearCounters" }] };
    case "skip":
      return { state: "skipped", effects: [{ type: "project", status: "success", detail: clip(`skipped: ${event.reason}`) }] };
    case "assume":
      return { state: "succeeded", effects: [{ type: "project", status: "success", detail: "assumed" }] };
    case "interrupted":
      return { state: "running", effects: [{ type: "counter", kind: "resume", value: ctx.resume.count + 1 }] };
    case "cancel":
      return { state: "cancelled", effects: [{ type: "project", status: "halted", detail: clip(event.reason) }] };
  }
}

export function isAllowed(state: StepState, type: EventType): boolean {
  return ALLOWED_EVENTS[state].includes(type);
}

const REDO_CAUSES: readonly ResetCause[] = ["restart", "loop", "rewind", "goto"];

export function forgetsChildren(from: StepState, event: StepEvent, to: StepState): boolean {
  if (to === "failed" || to === "cancelled") return true;
  if (event.type !== "reset") return false;
  return REDO_CAUSES.includes(event.cause) || from === "failed" || from === "cancelled";
}

export function transition(state: StepState, event: StepEvent, ctx: TransitionCtx): TransitionResult {
  if (!isAllowed(state, event.type)) return { ok: false, reason: `${event.type} is not allowed while a step is ${state}` };
  return { ok: true, ...next(state, event, ctx) };
}
