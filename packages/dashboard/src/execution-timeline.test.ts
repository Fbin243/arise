import { describe, expect, it } from "bun:test";
import type { TimelineTransition, TranscriptSession } from "./api";
import { executionRows, executions } from "./execution-timeline";
import { sessionSegments } from "./session-segments";
import { transcriptTurns } from "./transcript";

const steps = [{ id: "build", kind: "agent", bot: "builder" }, { id: "gate", kind: "approval", bot: null }];
const transition = (id: number, stepId: string, to: TimelineTransition["to"], at: number): TimelineTransition => ({
  id, stepId, to, at, from: "pending", event: "start", sinceStart: 0,
});
const session: TranscriptSession = { sessionId: "s1", agent: "builder", title: "Build", created: 11, cost: 1, entries: [] };
const prompt = (ts: number) => ({ kind: "prompt" as const, ts, text: `prompt ${ts}`, truncated: false });

describe("execution timeline", () => {
  it("keeps loops, reruns and resumed running intervals separate", () => {
    const rows = executions([
      transition(1, "build", "running", 10),
      transition(2, "build", "paused", 20),
      transition(3, "build", "running", 30),
      transition(4, "build", "succeeded", 40),
      transition(5, "build", "pending", 50),
      transition(6, "build", "ready", 51),
      transition(7, "build", "running", 60),
      transition(8, "build", "failed", 70),
    ], steps);
    expect(rows.map((run) => [run.started, run.ended, run.attempt, run.state])).toEqual([
      [10, 30, 1, "paused"], [30, 40, 2, "succeeded"], [60, 70, 3, "failed"],
    ]);
    expect(new Set(rows.map((run) => run.id)).size).toBe(3);
  });

  it("interleaves reused sessions and system steps, merging prompts within a run", () => {
    const runs = executions([
      transition(1, "build", "running", 10), transition(2, "build", "succeeded", 20),
      transition(3, "gate", "waiting", 21), transition(4, "gate", "succeeded", 29),
      transition(5, "build", "running", 30), transition(6, "build", "succeeded", 50),
    ], steps);
    const turns = transcriptTurns([{ ...session, entries: [prompt(11), prompt(31), prompt(41)] }]);
    const rows = executionRows(runs, sessionSegments(turns, runs));
    expect(rows.map((row) => [row.started, row.execution?.stepId, row.turn?.turnNumber, row.turn?.entries.length])).toEqual([
      [11, "build", 1, 1], [21, "gate", undefined, undefined], [31, "build", 2, 2],
    ]);
    expect(rows.flatMap((row) => row.turn ? [row.turn.session.sessionId] : [])).toEqual(["s1", "s1"]);
  });

  it("retains unmatched sessions and refuses ambiguous concurrent agent attribution", () => {
    const runs = executions([transition(1, "build", "running", 10), transition(2, "other", "running", 10)], [...steps, { id: "other", kind: "agent", bot: "builder" }]);
    const turns = transcriptTurns([{ ...session, entries: [prompt(11)] }, { ...session, sessionId: "unmatched", agent: "unknown", created: 12 }]);
    const rows = executionRows(runs, sessionSegments(turns, runs));
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.turn).every((row) => row.execution === undefined)).toBe(true);
    expect(rows.map((row) => row.started)).toEqual([10, 10, 11, 12]);
  });

  it("closes reset intervals without extending them through idle time", () => {
    expect(executions([transition(2, "gate", "pending", 20), transition(1, "gate", "waiting", 10)], steps))
      .toMatchObject([{ started: 10, ended: 20, agent: null }]);
    expect(executionRows([], [])).toEqual([]);
    expect(executions([transition(1, "gate", "skipped", 10)], steps)).toMatchObject([{ started: 10, ended: 10 }]);
  });

  it("keeps ten thousand prompts of one run in a single row", () => {
    const turns = transcriptTurns([{ ...session, entries: Array.from({ length: 10_000 }, (_, index) => prompt(index + 11)) }]);
    const runs = executions([transition(1, "build", "running", 10)], steps);
    const rows = executionRows(runs, sessionSegments(turns, runs));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.turn?.entries).toHaveLength(10_000);
    expect(rows[0]?.turn?.prompts).toBe(10_000);
  });
});
