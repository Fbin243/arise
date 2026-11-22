import { describe, expect, it } from "bun:test";
import { type Signal, SignalSchema } from "@arise/sdk";
import { LEGACY_SIGNALS, type LegacySignal, legacySignal } from "./signals.js";

describe("legacySignal", () => {
  const cases: [LegacySignal, string, Signal][] = [
    ["approve", "", { kind: "decide", choice: "approve" }],
    ["accept", "", { kind: "decide", choice: "accept" }],
    ["answer", "1B", { kind: "decide", choice: "answer", note: "1B" }],
    ["reject", "", { kind: "stop", reason: "rejected by human" }],
    ["feedback", "add rollback", { kind: "message", text: "add rollback" }],
    ["steer", "go left", { kind: "message", text: "go left" }],
    ["reply", "ok", { kind: "message", text: "ok" }],
  ];

  it.each(cases)("maps %s onto one of the four signals", (name, text, expected) => {
    expect(legacySignal(name, text)).toEqual(expected);
  });

  it("covers every legacy name and always yields a valid signal", () => {
    expect(cases.map(([name]) => name).sort()).toEqual([...LEGACY_SIGNALS].sort());
    for (const [name, text] of cases) expect(SignalSchema.safeParse(legacySignal(name, text || "x")).success).toBe(true);
  });
});
