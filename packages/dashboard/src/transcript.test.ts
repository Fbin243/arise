import { describe, expect, it } from "vitest";
import type { TranscriptEntry, TranscriptSession } from "./api";
import { countByKind, formatCost, isTruncated, sessionLabel, statusMark } from "./transcript";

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

  it("formats cost to cents", () => {
    expect(formatCost(0.456)).toBe("$0.46");
    expect(formatCost(0)).toBe("$0.00");
  });

  it("builds a session label and skips empty parts", () => {
    expect(sessionLabel(session, () => "t")).toBe("builder · builder: do it · t · $0.46");
    expect(sessionLabel({ ...session, title: "" }, () => "t")).toBe("builder · t · $0.46");
  });

  it("detects truncation", () => {
    const text: TranscriptEntry = { kind: "text", ts: 1, text: "x", truncated: true };
    const err: TranscriptEntry = { kind: "error", ts: 1, text: "x" };
    expect(isTruncated(text)).toBe(true);
    expect(isTruncated(err)).toBe(false);
  });

  it("counts entries by kind", () => {
    const entries: TranscriptEntry[] = [
      { kind: "text", ts: 1, text: "a", truncated: false },
      { kind: "text", ts: 2, text: "b", truncated: false },
      { kind: "error", ts: 3, text: "c" },
    ];
    expect(countByKind(entries)).toEqual({ prompt: 0, text: 2, reasoning: 0, tool: 0, error: 1 });
  });
});
