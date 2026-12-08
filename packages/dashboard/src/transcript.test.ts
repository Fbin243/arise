import { describe, expect, it } from "bun:test";
import type { TranscriptEntry, TranscriptSession } from "./api";
import { activeTranscriptTurns, isTruncated, sessionLabel, statusMark, transcriptTurns } from "./transcript";

const session: TranscriptSession = {
  sessionId: "s1",
  agent: "builder",
  title: "builder: do it",
  created: 1000,
  cost: 0.456,
  entries: [],
};

describe("transcript helpers", () => {
  it("marks tool status", () => {
    expect(statusMark("completed")).toBe("✓");
    expect(statusMark("error")).toBe("✗");
    expect(statusMark("running")).toBe("…");
  });

  it("builds a session label and skips empty parts", () => {
    expect(sessionLabel(session, () => "t")).toBe("builder · builder: do it · t");
    expect(sessionLabel({ ...session, title: "" }, () => "t")).toBe("builder · t");
    expect(sessionLabel(session, () => "t")).not.toContain("$");
  });

  it("orders conversation turns across reused sessions without changing the source", () => {
    const builder: TranscriptSession = {
      ...session,
      entries: [
        { kind: "prompt", ts: 1000, text: "Build", truncated: false },
        { kind: "text", ts: 1100, text: "Built", truncated: false },
        { kind: "reasoning", ts: 1050, text: "Considered changes", truncated: false },
        { kind: "prompt", ts: 3000, text: "Repair", truncated: false },
        { kind: "text", ts: 3100, text: "Repaired", truncated: false },
      ],
    };
    const reviewer: TranscriptSession = {
      ...session, sessionId: "s2", agent: "reviewer", created: 2000,
      entries: [{ kind: "prompt", ts: 2000, text: "Review", truncated: false }],
    };
    const turns = transcriptTurns([reviewer, builder]);
    expect(turns.map((turn) => [turn.session.sessionId, turn.sessionNumber, turn.turnNumber, turn.started])).toEqual([
      ["s1", 1, 1, 1000], ["s2", 2, 1, 2000], ["s1", 1, 2, 3000],
    ]);
    expect(turns.map((turn) => turn.entries.map((entry) => entry.kind))).toEqual([
      ["prompt", "reasoning", "text"], ["prompt"], ["prompt", "text"],
    ]);
    expect(builder.entries.map((entry) => entry.ts)).toEqual([1000, 1100, 1050, 3000, 3100]);
    expect(transcriptTurns([reviewer, builder]).map((turn) => turn.id)).toEqual(turns.map((turn) => turn.id));
  });

  it("keeps empty sessions, unprompted reasoning and equal timestamps deterministic", () => {
    const reasoning: TranscriptEntry = { kind: "reasoning", ts: 1100, text: "Considered changes", truncated: false };
    const source: TranscriptSession = {
      ...session, entries: [
        { kind: "text", ts: 1300, text: "Later", truncated: false },
        reasoning,
        { kind: "text", ts: 1200, text: "Earlier", truncated: false },
      ],
    };
    const turns = transcriptTurns([{ ...session, sessionId: "z", created: 2000 }, source]);
    expect(turns.map((turn) => turn.session.sessionId)).toEqual(["s1", "z"]);
    expect(turns[0]?.entries.map((entry) => entry.ts)).toEqual([1100, 1200, 1300]);
    expect(turns[1]?.entries).toEqual([]);
    expect(turns[1]?.started).toBe(2000);
    expect(transcriptTurns([{ ...session, sessionId: "z" }, session]).map((turn) => turn.session.sessionId)).toEqual(["s1", "z"]);
    expect(transcriptTurns([])).toEqual([]);
    expect(transcriptTurns([{ ...source, entries: [reasoning] }])[0]?.entries).toEqual([reasoning]);
  });

  it("detects truncation", () => {
    const text: TranscriptEntry = { kind: "text", ts: 1, text: "x", truncated: true };
    const err: TranscriptEntry = { kind: "error", ts: 1, text: "x" };
    expect(isTruncated(text)).toBe(true);
    expect(isTruncated(err)).toBe(false);
  });

  it("marks only current turns for running agents and never substitutes an older conversation", () => {
    const turns = transcriptTurns([
      { ...session, entries: [{ kind: "prompt", ts: 1000, text: "Old", truncated: false }, { kind: "prompt", ts: 3000, text: "Current", truncated: false }] },
      { ...session, sessionId: "review", agent: "reviewer", created: 2000 },
    ]);
    expect([...activeTranscriptTurns(turns, undefined, "s1")]).toEqual(["s1:1"]);
    expect([...activeTranscriptTurns(turns, [], "s1")]).toEqual([]);
    expect([...activeTranscriptTurns(turns, [{ agent: "reviewer", startedAt: 2500 }], "s1")]).toEqual([]);
    expect([...activeTranscriptTurns(turns, [{ agent: "builder", startedAt: null }], "s1")]).toEqual([]);
    expect([...activeTranscriptTurns(turns, [{ agent: "builder", startedAt: 2900 }, { agent: "reviewer", startedAt: 2000 }])]).toEqual(["s1:1", "review:0"]);
    expect([...activeTranscriptTurns([], undefined)]).toEqual([]);
  });

  it("marks the review turn but not the earlier draft in the same reused session", () => {
    const turns = transcriptTurns([{
      ...session, agent: "reviewer", title: "quest:12345678",
      entries: [
        { kind: "prompt", ts: 1100, text: "Draft", truncated: false },
        { kind: "prompt", ts: 3000, text: "Review", truncated: false },
      ],
    }]);
    expect(turns.map((turn) => [turn.id, turn.turnNumber, turn.lastTurnNumber, turn.started, turn.resumed])).toEqual([["s1:0", 1, 2, 1100, 3000]]);
    expect([...activeTranscriptTurns(turns, [{ agent: "reviewer", startedAt: 2900 }], "s1")]).toEqual(["s1:0"]);
    expect([...activeTranscriptTurns(turns, [{ agent: "reviewer", startedAt: 3100 }], "s1")]).toEqual([]);
  });

  it("keeps follow-up prompts in one entry and splits only when a session resumes after another", () => {
    const prompt = (ts: number, text: string): TranscriptEntry => ({ kind: "prompt", ts, text, truncated: false });
    const implementer: TranscriptSession = {
      ...session, sessionId: "impl", agent: "implementer",
      entries: [prompt(1000, "Build"), prompt(1200, "Shell finished"), prompt(1300, "Background done"), prompt(4000, "Fix review")],
    };
    const reviewer: TranscriptSession = { ...session, sessionId: "rev", agent: "reviewer", created: 2000, entries: [prompt(2000, "Review"), prompt(2100, "Tool result")] };
    const turns = transcriptTurns([implementer, reviewer]);
    expect(turns.map((turn) => [turn.id, turn.turnNumber, turn.lastTurnNumber, turn.entries.length])).toEqual([
      ["impl:0", 1, 3, 3], ["rev:0", 1, 2, 2], ["impl:3", 4, 4, 1],
    ]);
    expect(implementer.entries).toHaveLength(4);
  });
});
