import type { ReactNode } from "react";

export type BubbleSide = "user" | "agent" | "error" | "system";

const tones: Record<BubbleSide, string> = {
  user: "ml-auto rounded-br-sm border-accent/40 bg-accent/12",
  agent: "mr-auto rounded-bl-sm border-line-2 bg-panel-2",
  error: "mr-auto rounded-bl-sm border-bad/50 bg-bad/8 text-bad",
  system: "mx-auto border-dashed border-line-2 bg-transparent text-muted",
};

export function ChatBubble({ side, author, children }: { side: BubbleSide; author: string; children: ReactNode }) {
  return <li data-side={side} className={`flex w-fit max-w-[88%] min-w-0 flex-col gap-1 rounded-lg border px-3 py-2 text-sm ${tones[side]}`}>
    <strong className={`font-display text-2xs tracking-[0.12em] uppercase ${side === "user" ? "self-end text-accent" : "text-muted"}`}>{author}</strong>
    <div className="min-w-0 wrap-anywhere">{children}</div>
  </li>;
}

export const thread = "m-0 flex list-none flex-col gap-2.5 p-0";
