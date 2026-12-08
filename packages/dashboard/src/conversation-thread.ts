export type ThreadSide = "user" | "agent" | "error" | "system";

export interface ThreadEntry {
  id: string;
  side: ThreadSide;
  text: string;
  markdown: boolean;
}

export interface OpeningStep {
  status: string;
  detail: string | null;
  outputFile: { reference: string; chars: number | null } | null;
}

export interface ThreadItem {
  id: string;
  kind: string;
  text: string;
}

const FAILED = new Set(["fail", "timeout", "halted"]);

function sideOf(kind: string): ThreadSide {
  if (kind === "chat.user") return "user";
  if (kind === "chat.error") return "error";
  if (kind === "chat.applied") return "system";
  return "agent";
}

function openingReply(step: OpeningStep, output: string | undefined): ThreadEntry | null {
  if (FAILED.has(step.status)) return { id: "opening-reply", side: "error", text: step.detail ?? `The agent stopped (${step.status}).`, markdown: false };
  if (step.status === "pending" || step.status === "running") return null;
  const text = step.outputFile === null ? step.detail : (output ?? step.detail);
  return text ? { id: "opening-reply", side: "agent", text, markdown: true } : null;
}

export function conversationEntries(prompt: string, step: OpeningStep | undefined, output: string | undefined, items: readonly ThreadItem[]): ThreadEntry[] {
  const opening: ThreadEntry = { id: "opening", side: "user", text: prompt, markdown: false };
  const reply = step ? openingReply(step, output) : null;
  const chat = items.map((item): ThreadEntry => ({ id: item.id, side: sideOf(item.kind), text: item.text, markdown: item.kind === "chat.reply" }));
  return reply ? [opening, reply, ...chat] : [opening, ...chat];
}

export function awaitingReply(step: OpeningStep | undefined, items: readonly ThreadItem[], closed: boolean): boolean {
  if (closed) return false;
  if (step === undefined || step.status === "pending" || step.status === "running") return true;
  return items.at(-1)?.kind === "chat.user";
}
