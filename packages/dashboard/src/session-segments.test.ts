import { describe, expect, it } from "bun:test";
import type { TimelineTransition, TranscriptEntry, TranscriptSession } from "./api";
import { executions } from "./execution-timeline";
import { activeSegments, reuseSegments, sessionSegments } from "./session-segments";
import { activeTranscriptTurns, transcriptTurns } from "./transcript";

const steps = [
  { id: "build", kind: "agent", bot: "builder" },
  { id: "plan", kind: "agent", bot: "builder" },
  { id: "check", kind: "script", bot: null },
];
let next = 0;
const move = (stepId: string, to: TimelineTransition["to"], at: number): TimelineTransition => ({ id: ++next, stepId, to, at, from: "pending", event: "start", sinceStart: 0 });
const prompt = (ts: number, text = `prompt ${ts}`): TranscriptEntry => ({ kind: "prompt", ts, text, truncated: false });
const job = (ts: number) => prompt(ts, `<background-result id="sh_${ts}" state="completed" command="make">\nok\n</background-result>`);
const reply = (ts: number): TranscriptEntry => ({ kind: "text", ts, text: `reply ${ts}`, truncated: false });
const session = (entries: TranscriptEntry[], sessionId = "s1", agent = "builder"): TranscriptSession => ({ sessionId, agent, title: "", created: 1, cost: 0, entries });

function segmentsOf(transitions: TimelineTransition[], sessions: TranscriptSession[]) {
  const runs = executions(transitions, steps);
  return sessionSegments(transcriptTurns(sessions), runs).map((segment) => ({
    session: segment.session.sessionId,
    part: segment.turnNumber,
    step: segment.runs.at(-1)?.stepId ?? null,
    runs: segment.runs.map((run) => run.attempt),
    entries: segment.entries.map((entry) => entry.ts),
    prompts: segment.prompts,
    jobs: segment.jobs,
  }));
}

describe("session segments", () => {
  it("keeps prompts and background results of one run together", () => {
    const result = segmentsOf([move("build", "running", 10), move("build", "succeeded", 100)], [
      session([prompt(11), reply(12), job(20), reply(21), prompt(30), job(40), reply(41)]),
    ]);
    expect(result).toEqual([{ session: "s1", part: 1, step: "build", runs: [1], entries: [11, 12, 20, 21, 30, 40, 41], prompts: 4, jobs: 2 }]);
  });

  it("merges an interrupted run with its resume when no other step ran", () => {
    const result = segmentsOf([
      move("build", "running", 10), move("build", "running", 20), move("build", "paused", 30),
      move("build", "ready", 40), move("build", "running", 41), move("build", "succeeded", 60),
    ], [session([prompt(11), prompt(21), prompt(42)])]);
    expect(result.map(({ part, runs, entries }) => ({ part, runs, entries }))).toEqual([{ part: 1, runs: [1, 2, 3], entries: [11, 21, 42] }]);
  });

  it("splits when another step ran before the agent step resumed", () => {
    const result = segmentsOf([
      move("build", "running", 10), move("build", "succeeded", 20),
      move("check", "running", 21), move("check", "failed", 25),
      move("build", "pending", 26), move("build", "ready", 27), move("build", "running", 30), move("build", "succeeded", 40),
    ], [session([prompt(11), job(15), prompt(31), job(35)])]);
    expect(result.map(({ part, step, runs, entries, jobs }) => ({ part, step, runs, entries, jobs }))).toEqual([
      { part: 1, step: "build", runs: [1], entries: [11, 15], jobs: 1 },
      { part: 2, step: "build", runs: [2], entries: [31, 35], jobs: 1 },
    ]);
  });

  it("splits a session reused by another agent step", () => {
    const result = segmentsOf([
      move("plan", "running", 10), move("plan", "succeeded", 20), move("build", "running", 21), move("build", "succeeded", 30),
    ], [session([prompt(11), prompt(22), job(25)])]);
    expect(result.map(({ step, entries }) => ({ step, entries }))).toEqual([{ step: "plan", entries: [11] }, { step: "build", entries: [22, 25] }]);
  });

  it("attaches a late background result unless another step started first", () => {
    const transitions = [move("build", "running", 10), move("build", "succeeded", 20), move("check", "running", 30), move("check", "succeeded", 31)];
    expect(segmentsOf(transitions, [session([prompt(11), job(25)])]).map(({ entries }) => entries)).toEqual([[11, 25]]);
    expect(segmentsOf(transitions, [session([prompt(11), job(35)])]).map(({ step, entries }) => ({ step, entries }))).toEqual([
      { step: "build", entries: [11] }, { step: null, entries: [35] },
    ]);
  });

  it("keeps a whole session together without timeline data and leaves concurrent runs unattributed", () => {
    expect(segmentsOf([], [session([prompt(1), job(2), prompt(3)])])).toMatchObject([{ step: null, entries: [1, 2, 3], prompts: 3, jobs: 1 }]);
    const concurrent = segmentsOf([move("build", "running", 10), move("plan", "running", 10)], [session([prompt(11), prompt(12)])]);
    expect(concurrent).toMatchObject([{ step: null, entries: [11, 12] }]);
  });

  it("keeps segment ids stable while a session grows", () => {
    const transitions = [move("build", "running", 10)];
    const runs = executions(transitions, steps);
    const before = sessionSegments(transcriptTurns([session([prompt(11), reply(12)])]), runs);
    const after = sessionSegments(transcriptTurns([session([prompt(11), reply(12), job(13), reply(14)])]), runs);
    expect(after.map((segment) => segment.id)).toEqual(before.map((segment) => segment.id));
    expect(after[0]?.entries).toHaveLength(4);
  });

  it("reuses unchanged segments so only the growing part rerenders", () => {
    const transitions = [move("plan", "running", 10), move("plan", "succeeded", 20), move("build", "running", 30)];
    const first = [prompt(11), reply(12)];
    const read = (tail: TranscriptEntry[]) => {
      const sessions = [session(first, "s1"), session(tail, "s2")];
      return sessionSegments(transcriptTurns(sessions), executions(transitions, steps));
    };
    const before = read([prompt(31)]);
    const after = reuseSegments(before, read([prompt(31), reply(32)]));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    const copies = after.map((segment) => ({ ...segment, entries: [...segment.entries] }));
    expect(reuseSegments(after, copies).every((segment, index) => segment === after[index])).toBe(true);
  });

  it("marks the merged segment running when its latest part started inside the running step", () => {
    const transitions = [move("build", "running", 10)];
    const turns = transcriptTurns([session([prompt(11), reply(12), prompt(50)])]);
    const segments = sessionSegments(turns, executions(transitions, steps));
    expect(segments).toHaveLength(1);
    expect(segments[0]?.parts).toHaveLength(2);
    const active = activeSegments(segments, activeTranscriptTurns(turns, [{ agent: "builder", startedAt: 40 }]));
    expect([...active]).toEqual(segments.map((segment) => segment.id));
    expect(activeSegments(segments, activeTranscriptTurns(turns, [{ agent: "builder", startedAt: 60 }])).size).toBe(0);
  });

  it("orders segments of separate sessions by start", () => {
    const result = segmentsOf([move("build", "running", 10)], [session([prompt(20)], "s2"), session([prompt(11)], "s1")]);
    expect(result.map(({ session: id }) => id)).toEqual(["s1", "s2"]);
  });
});
