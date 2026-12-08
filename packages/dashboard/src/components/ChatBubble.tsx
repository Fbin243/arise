import type { ReactNode } from "react";
import type { StoredAvatar } from "../agent-avatar";
import { AgentAvatar } from "./AgentAvatar";
import { Icon } from "./Icon";

export type BubbleSide = "user" | "agent" | "error" | "system";

const bubbles: Record<BubbleSide, string> = {
  user: "rounded-2xl rounded-br-md bg-accent/15",
  agent: "rounded-2xl rounded-bl-md bg-panel-2",
  error: "rounded-2xl rounded-bl-md bg-bad/10 text-bad",
  system: "bg-transparent text-center text-xs text-muted",
};

function Badge({ side, agent, avatar }: { side: BubbleSide; agent: string | undefined; avatar: StoredAvatar | null }) {
  if (side === "agent" && agent !== undefined) return <AgentAvatar id={agent} avatar={avatar} size={32} className="mt-0.5" />;
  if (side === "error") return <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-bad/15 text-bad"><Icon name="close" /></span>;
  return null;
}

export function ChatBubble({ side, author, agent, avatar = null, children }: {
  side: BubbleSide; author: string; agent?: string; avatar?: StoredAvatar | null; children: ReactNode;
}) {
  if (side === "system") {
    return <li data-side={side} className="mx-auto flex max-w-[88%] min-w-0 flex-col items-center gap-0.5 px-2 py-1 text-xs text-muted">
      <span className="font-display text-3xs tracking-[0.14em] uppercase opacity-70">{author}</span>
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </li>;
  }
  const mine = side === "user";
  return <li data-side={side} className={`flex min-w-0 max-w-[92%] items-start gap-2.5 ${mine ? "ml-auto flex-row-reverse" : "mr-auto"}`}>
    <Badge side={side} agent={agent} avatar={avatar} />
    <div className={`flex min-w-0 flex-col gap-1 ${mine ? "items-end" : ""}`}>
      <span className={`font-display text-3xs tracking-[0.14em] uppercase ${mine ? "sr-only" : "text-muted"}`}>{author}</span>
      <div className={`min-w-0 px-3.5 py-2 text-sm wrap-anywhere ${bubbles[side]}`}>{children}</div>
    </div>
  </li>;
}

export const thread = "m-0 flex list-none flex-col gap-3.5 p-0";
