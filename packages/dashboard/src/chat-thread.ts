import type { BubbleSide } from "./components/ChatBubble";

interface ThreadMessage {
  id: number;
  role: string;
  createdAt: number;
}

interface ThreadTurn {
  id: string;
  started: number;
}

export type ChatThreadItem<M, T> =
  | { kind: "message"; key: string; at: number; message: M }
  | { kind: "turn"; key: string; at: number; turn: T };

export function chatThread<M extends ThreadMessage, T extends ThreadTurn>(messages: readonly M[], turns: readonly T[]): ChatThreadItem<M, T>[] {
  const first = messages[0]?.createdAt ?? Number.NEGATIVE_INFINITY;
  const items: ChatThreadItem<M, T>[] = [
    ...messages.map((message) => ({ kind: "message" as const, key: `m${message.id}`, at: message.createdAt, message })),
    ...turns.filter((turn) => turn.started >= first).map((turn) => ({ kind: "turn" as const, key: `t${turn.id}`, at: turn.started, turn })),
  ];
  return items.sort((a, b) => a.at - b.at || rank(a.kind) - rank(b.kind));
}

function rank(kind: "message" | "turn"): number {
  return kind === "message" ? 0 : 1;
}

export function sideOf(role: string): BubbleSide {
  switch (role) {
    case "user":
      return "user";
    case "error":
      return "error";
    case "system":
      return "system";
    default:
      return "agent";
  }
}
