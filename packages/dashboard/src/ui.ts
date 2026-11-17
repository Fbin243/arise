import type { Lane, TranscriptEntry } from "./api";
import type { Tone } from "./lanes";

const control = "rounded-lg border px-3 py-1.75 outline-none transition-[border-color,background-color,box-shadow,transform] duration-150";
const focus = "focus:border-accent focus:ring-3 focus:ring-accent/18";
const clickable = "cursor-pointer disabled:cursor-not-allowed disabled:opacity-45";
const hover = "enabled:hover:border-line-2 enabled:hover:bg-hover";

export const field = `${control} ${focus} border-line bg-panel-2`;
export const bareField = `${control} focus:ring-3 focus:ring-accent/18 border-transparent bg-transparent`;
export const button = `${control} ${clickable} ${hover} border-line bg-panel-2`;
export const ghostButton = `${control} ${clickable} ${hover} border-line bg-transparent`;
export const dangerButton = `${control} ${clickable} ${hover} border-bad/40 bg-bad/10 text-bad`;
export const primaryButton = `${control} ${clickable} border-transparent bg-linear-135 from-accent to-accent-2 font-semibold text-white enabled:hover:from-accent-hover enabled:hover:to-accent-2-hover`;

export const muted = "text-muted opacity-60";
const chipBase = "rounded-full border border-line px-2 py-0.5 text-3xs";
export const chip = `${chipBase} bg-white/8 text-muted`;
export const chipOk = `${chipBase} bg-ok/20 text-muted`;
export const chipCost = `${chipBase} ml-auto bg-white/8 text-fg`;
export const reason = "mt-2 rounded-md bg-bad/8 px-2 py-1.5 text-xs whitespace-pre-wrap wrap-anywhere text-bad";
export const sectionTitle = "mt-4.5 mb-2 text-md font-bold tracking-[0.08em] text-muted uppercase";
export const actions = "my-3 flex flex-wrap items-center gap-2";
export const panel =
  "fixed inset-y-0 right-0 z-10 w-[min(560px,100%)] animate-slide overflow-y-auto border-l border-line-2 bg-bg-2 p-5 shadow-panel";
export const panelHeader = "flex items-start justify-between gap-3";
export const panelTitle = "mt-2 text-2xl leading-[1.3] font-bold";
export const terminal = "overflow-y-auto rounded-card border border-term-line bg-term px-2.5 py-2 font-mono text-xs";

export const laneBorder: Record<Lane, string> = {
  needs_you: "border-bad/35",
  working: "border-line",
  in_review: "border-line",
  ready_to_merge: "border-line",
  cleared: "border-line",
};

export const laneDot: Record<Lane, string> = {
  needs_you: "bg-bad shadow-[0_0_8px_var(--color-bad)]",
  working: "bg-accent shadow-[0_0_8px_var(--color-accent)]",
  in_review: "bg-accent-2",
  ready_to_merge: "bg-ok",
  cleared: "bg-ok",
};

export const cardEdge: Record<Lane, string> = {
  needs_you: "border-l-bad",
  working: "border-l-accent",
  in_review: "border-l-accent-2",
  ready_to_merge: "border-l-ok",
  cleared: "border-l-ok",
};

export const stepTone: Record<"done" | "current" | "todo", string> = {
  done: "bg-accent",
  current: "animate-glow bg-linear-90 from-accent to-accent-2",
  todo: "bg-line",
};

export const timelineDot: Record<Tone, string> = {
  agent: "before:bg-accent",
  ok: "before:bg-ok",
  bad: "before:bg-bad",
  plain: "before:bg-line-2",
};

const pillTones: [string[], string][] = [
  [["working", "idle"], "bg-accent/15 text-pill-agent"],
  [["pr_open", "review_pending", "draft"], "bg-accent-2/15 text-pill-review"],
  [["cleared", "mergeable", "approved"], "bg-ok/14 text-ok"],
  [["needs_input", "ci_failed", "merge_conflict", "changes_requested", "terminated"], "bg-bad/14 text-bad"],
  [["awaiting_answers", "awaiting_plan", "awaiting_approval"], "bg-warn/15 text-warn"],
];

const statusLabels: Record<string, string> = {
  awaiting_approval: "awaiting approval",
  awaiting_answers: "awaiting answers",
  awaiting_plan: "awaiting plan",
};

export function statusLabel(status: string): string {
  return statusLabels[status] ?? status.replace(/_/g, " ");
}

export function pill(status: string): string {
  const tone = pillTones.find(([statuses]) => statuses.includes(status))?.[1] ?? "bg-panel-2 text-muted";
  return `inline-block rounded-full px-2.25 py-px text-2xs font-semibold capitalize ${tone}`;
}

export const errorText = "text-md text-err";
export const row = "grid gap-2 rounded-card border border-white/8 p-3 mb-2";
export const inline = "flex items-center gap-2";

export const livePanel = `${terminal} max-h-65`;
export const liveLine = "flex gap-2 py-0.5";
export const liveAgent = "min-w-14 text-agent";
export const liveText = "wrap-anywhere whitespace-pre-wrap";

export const liveTone: Record<"tool" | "text" | "reasoning" | "result" | "step" | "error", string> = {
  tool: "text-tool",
  text: "",
  reasoning: "text-muted italic",
  result: "text-result opacity-80",
  step: "text-dim",
  error: "text-bad",
};

export const transcriptBox = `${terminal} max-h-130`;
export const transcriptEntry = "py-0.75";
export const transcriptPre = "my-1 font-[inherit] wrap-anywhere whitespace-pre-wrap";
export const transcriptSummary = "cursor-pointer";
export const transcriptEmpty = "py-1.5 text-faint";
export const transcriptIoLabel = "mt-1 text-3xs text-dim uppercase";
export const transcriptToolPre =
  "my-1 max-h-75 overflow-auto rounded-md border border-line bg-panel px-2 py-1.5 font-[inherit] wrap-anywhere whitespace-pre-wrap text-result";

export const transcriptEntryTone: Record<TranscriptEntry["kind"], string> = {
  text: "text-fg",
  reasoning: "text-muted italic",
  prompt: "text-dim",
  tool: "",
  error: "text-bad",
};

export const toolStatusTone: Record<"completed" | "error" | "running", { name: string; mark: string }> = {
  completed: { name: "text-tool", mark: "text-result" },
  error: { name: "text-bad", mark: "text-bad" },
  running: { name: "text-tool", mark: "text-warn" },
};

export const option = `${button} my-1.5 block w-full text-left`;
export const planBox = "my-3.5 rounded-panel border border-warn/35 bg-warn/5 p-3.5";
export const planTitle = "mb-2.5 text-base font-bold text-warn";
export const planPre = "max-h-80 overflow-auto rounded-lg bg-panel p-2.5 text-sm whitespace-pre-wrap";
export const questionSet = "mb-2.5 rounded-card border border-line bg-panel px-3 py-2.5";
