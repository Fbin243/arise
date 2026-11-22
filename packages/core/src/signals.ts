import type { Signal } from "@arise/sdk/plugin";

export type LegacySignal = "approve" | "reject" | "accept" | "answer" | "feedback" | "steer" | "reply";

export const LEGACY_SIGNALS: readonly LegacySignal[] = ["approve", "reject", "accept", "answer", "feedback", "steer", "reply"];

export function legacySignal(name: LegacySignal, text = ""): Signal {
  switch (name) {
    case "approve":
      return { kind: "decide", choice: "approve" };
    case "accept":
      return { kind: "decide", choice: "accept" };
    case "answer":
      return { kind: "decide", choice: "answer", note: text };
    case "reject":
      return { kind: "stop", reason: "rejected by human" };
    case "feedback":
    case "steer":
    case "reply":
      return { kind: "message", text };
  }
}
