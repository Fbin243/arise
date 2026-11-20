import { describe, expect, it } from "bun:test";
import { SignalSchema, isStepSignal } from "./signals.js";

describe("signals", () => {
  it("parses the four commands", () => {
    expect(SignalSchema.parse({ kind: "decide", choice: "approve" })).toEqual({ kind: "decide", choice: "approve" });
    expect(SignalSchema.parse({ kind: "decide", choice: "answer", note: "1B" })).toEqual({ kind: "decide", choice: "answer", note: "1B" });
    expect(SignalSchema.parse({ kind: "message", text: "hello" })).toEqual({ kind: "message", text: "hello" });
    expect(SignalSchema.parse({ kind: "resume" })).toEqual({ kind: "resume" });
    expect(SignalSchema.parse({ kind: "stop", reason: "done" })).toEqual({ kind: "stop", reason: "done" });
  });

  it("rejects unknown kinds and empty payloads", () => {
    expect(SignalSchema.safeParse({ kind: "approve" }).success).toBe(false);
    expect(SignalSchema.safeParse({ kind: "decide", choice: "" }).success).toBe(false);
    expect(SignalSchema.safeParse({ kind: "message", text: "" }).success).toBe(false);
    expect(SignalSchema.safeParse({ kind: "decide" }).success).toBe(false);
  });

  it("tells step signals from lifecycle commands", () => {
    expect(isStepSignal({ kind: "decide", choice: "approve" })).toBe(true);
    expect(isStepSignal({ kind: "message", text: "x" })).toBe(true);
    expect(isStepSignal({ kind: "resume" })).toBe(false);
    expect(isStepSignal({ kind: "stop" })).toBe(false);
  });
});
