import { describe, expect, it } from "bun:test";
import type { TranscriptEntry, TranscriptSession } from "./api";
import { activeTranscriptTurns, isTruncated, sessionLabel, statusMark, transcriptTurns, turnTrigger } from "./transcript";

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
    expect(turns.map((turn) => turn.id)).toEqual(["s1:0", "s1:1"]);
    expect([...activeTranscriptTurns(turns, [{ agent: "reviewer", startedAt: 2900 }], "s1")]).toEqual(["s1:1"]);
  });
});

it("each turn names what started it: the step prompt, a later prompt, a background job, or nothing", () => {
  const job = "<background-result kind=\"shell\" id=\"sh_9\" state=\"completed\" command=\"go test\">\nok\nExit code: 0\n</background-result>";
  const turns = transcriptTurns([{
    sessionId: "s", agent: "tester", title: "Run", created: 0, cost: 0, entries: [
      { kind: "text", ts: 1, text: "Resumed", truncated: false },
      { kind: "prompt", ts: 2, text: "Run tests", truncated: false },
      { kind: "prompt", ts: 3, text: job, truncated: false },
      { kind: "prompt", ts: 4, text: "Fix it", truncated: false },
    ],
  }]);
  expect(turns.map((turn) => turn.trigger.kind)).toEqual(["start", "prompt", "background", "prompt"]);
  expect(turnTrigger([{ kind: "prompt", ts: 1, text: "Go", truncated: false }], 1)).toEqual({ kind: "step" });
  const background = turns[2]?.trigger;
  expect(background?.kind === "background" ? [background.result.id, background.result.exitCode] : []).toEqual(["sh_9", 0]);
});
