import { type ReactNode, useState } from "react";
import type { StoredAvatar } from "../agent-avatar";
import { AgentAvatar } from "./AgentAvatar";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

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

export function clockLabel(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function fullDateLabel(at: number): string {
  return new Date(at).toLocaleString([], { dateStyle: "full", timeStyle: "medium" });
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => setCopied(true));
  };
  return <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy message"} className="size-6 min-h-6 min-w-6 p-0" onClick={copy} />;
}

function Meta({ at, text }: { at: number | undefined; text: string | undefined }) {
  if (at === undefined && text === undefined) return null;
  return <div className="flex items-center gap-1 text-3xs text-muted">
    {at !== undefined && <time dateTime={new Date(at).toISOString()} title={fullDateLabel(at)}>{clockLabel(at)}</time>}
    {text !== undefined && text !== "" && <CopyButton text={text} />}
  </div>;
}

export function ChatBubble({ side, author, agent, avatar = null, at, copyText, children }: {
  side: BubbleSide; author: string; agent?: string; avatar?: StoredAvatar | null; at?: number; copyText?: string; children: ReactNode;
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
      {side !== "error" && <Meta at={at} text={copyText} />}
    </div>
  </li>;
}

export const thread = "m-0 flex list-none flex-col gap-3.5 p-0";
