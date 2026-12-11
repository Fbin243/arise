import type { Lane, TranscriptEntry } from "./api";
import type { ToolCategory } from "./transcript";

const motion = "transition-[border-color,background-color,color] duration-150 ease-sys";
const control = `min-h-9 min-w-0 border px-3 py-1.5 text-md outline-none ${motion}`;
const focus = "focus:border-accent";
const clickable = "cursor-pointer disabled:cursor-not-allowed disabled:opacity-55";
const caps = "font-display text-xs font-semibold tracking-[0.12em] uppercase";

export const field = `${control} ${focus} max-w-full border-edge bg-bg text-fg placeholder:text-dim`;
export const button = `${control} ${clickable} ${caps} border-edge bg-panel-2 text-fg enabled:hover:border-accent enabled:hover:text-accent`;
export const ghostButton = `${control} ${clickable} ${caps} border-edge bg-transparent text-muted enabled:hover:border-fg enabled:hover:text-fg`;
export const dangerButton = `${control} ${clickable} ${caps} border-bad/50 bg-transparent text-bad enabled:hover:border-bad enabled:hover:bg-bad/10`;
export const primaryButton = `${control} ${clickable} ${caps} border-accent bg-accent text-accent-ink enabled:hover:border-accent-hi enabled:hover:bg-accent-hi`;
export const iconButton = "icon-action text-muted enabled:hover:text-accent";

export const surface = "min-w-0 border border-line bg-panel";
export const sysWindow = "frame min-w-0 border border-line-2 bg-panel";
export const label = "font-display text-2xs font-semibold tracking-[0.16em] text-muted uppercase";
export const fieldLabel = "text-xs font-medium text-muted";
export const meta = "font-mono text-xs text-dim";
export const num = "font-mono tabular-nums";
export const muted = "text-dim";
export const hint = "text-xs text-dim";

const chipBase = "inline-flex items-center border px-1.5 py-px font-mono text-3xs transition-colors duration-200 ease-sys";
export const chip = `${chipBase} border-line-2 text-muted`;
export const chipOk = `${chipBase} border-ok/40 text-ok`;
export const reason = "mt-2 border-l-2 border-bad bg-bad/8 px-2.5 py-1.5 text-xs whitespace-pre-wrap wrap-anywhere text-bad";
export const sectionTitle = `${label} mt-6 mb-2.5 flex items-center gap-2 border-b border-line pb-1.5`;
export const actions = "my-3 flex flex-wrap items-center gap-2";
export const backdrop = "fixed inset-0 z-9 cursor-default bg-bg/75 motion-fade";
export const panel =
  "fixed inset-y-0 right-0 z-10 flex w-[min(37.5rem,100%)] motion-drawer flex-col overflow-x-hidden overflow-y-auto border-l border-accent/40 bg-bg-2 px-5 pt-0 pb-5 *:shrink-0";
export const panelHeader = "sticky top-0 z-1 -mx-5 mb-1 flex items-start justify-between gap-3 border-b border-line bg-bg-2 px-5 pt-4 pb-3";
export const panelTitle = "mt-1.5 font-display text-2xl leading-tight font-semibold wrap-anywhere";
export const terminal = "overflow-y-auto border border-line bg-bg px-3 py-2 font-mono text-xs";
export const tableBox = "min-w-0 max-w-full overflow-x-auto overscroll-x-contain";
export const table = "w-full border-collapse border border-line bg-panel text-md";
export const th = `${label} border-b border-line-2 px-3 py-2 text-left`;
export const td = "border-b border-line px-3 py-1.75";
export const tabs = "inline-flex w-fit max-w-full min-w-0 overflow-x-auto border border-edge bg-panel";
export const tab = `inline-flex min-h-8.5 shrink-0 cursor-pointer items-center justify-center border-r border-edge px-3 py-1 text-center whitespace-nowrap last:border-r-0 ${caps} ${motion}`;
export const tabOn = "bg-accent/12 text-accent";
export const tabOff = "text-muted hover:bg-panel-2 hover:text-fg";

export const laneMark: Record<Lane, string> = {
  needs_you: "bg-alert",
  working: "bg-accent",
  waiting: "bg-warn",
  done: "bg-ok",
  terminated: "bg-bad",
};

export const laneText: Record<Lane, string> = {
  needs_you: "text-alert",
  working: "text-accent",
  waiting: "text-warn",
  done: "text-ok",
  terminated: "text-bad",
};

export const cardEdge: Record<Lane, string> = {
  needs_you: "border-l-alert",
  working: "border-l-accent",
  waiting: "border-l-warn",
  done: "border-l-ok/60",
  terminated: "border-l-bad/60",
};

export const stepTone: Record<"done" | "current" | "todo", string> = {
  done: "bg-accent",
  current: "animate-pulse bg-accent",
  todo: "bg-line-2",
};

const pillTones: [string[], string][] = [
  [["working", "running", "idle"], "border-accent/50 text-accent"],
  [["pr_open", "review_pending", "draft", "waiting"], "border-line-2 text-fg"],
  [["done", "mergeable", "approved"], "border-ok/50 text-ok"],
  [["needs_input", "ci_failed", "merge_conflict", "changes_requested", "terminated"], "border-bad/50 text-bad"],
  [["awaiting_answers", "awaiting_plan", "awaiting_approval"], "border-warn/50 text-warn"],
];

const statusLabels: Record<string, string> = {
  awaiting_approval: "awaiting approval",
  awaiting_answers: "awaiting answers",
  awaiting_plan: "awaiting plan",
};

export function isQuestLive(quest: { activity: string; waitingOnRuntime?: boolean | undefined }): boolean {
  return quest.activity === "active" || quest.waitingOnRuntime === true;
}

export function statusLabel(status: string, waitingOnRuntime?: boolean): string {
  if (waitingOnRuntime) return "Waiting for you";
  return statusLabels[status] ?? status.replace(/_/g, " ");
}

export function pill(status: string): string {
  const tone = pillTones.find(([statuses]) => statuses.includes(status))?.[1] ?? "border-line-2 text-muted";
  return `inline-flex items-center border px-1.5 py-px font-display text-3xs font-semibold tracking-[0.12em] uppercase transition-colors duration-200 ease-sys ${tone}`;
}

export const errorText = "min-w-0 max-h-64 overflow-y-auto overscroll-contain text-md whitespace-pre-wrap wrap-anywhere text-bad";

export const transcriptBox = "bg-bg font-sans text-sm [&_.markdown-arise]:text-[length:inherit] [&_[data-log-format=text]]:font-sans [&_[data-log-format=text]]:text-[length:inherit] [&_[data-log-format=text]>code]:font-[inherit]";
export const transcriptEntry = "min-w-0";
export const transcriptPre = "my-0.5 font-[inherit] wrap-anywhere whitespace-pre-wrap";
export const transcriptSummary = "cursor-pointer";
export const transcriptEmpty = "px-3 py-2 text-dim";
export const transcriptIoLabel = `${label} mt-1.5 text-3xs`;
export const transcriptRow = "grid min-w-0 grid-cols-[4.75rem_minmax(0,1fr)] items-start gap-2 px-3 py-1 hover:bg-panel-2/40";
export const transcriptLine = "flex min-w-0 cursor-pointer list-none items-baseline gap-2 [&::-webkit-details-marker]:hidden";
export const transcriptChip = "inline-flex shrink-0 items-center gap-1 border px-1 text-3xs whitespace-nowrap";

const badge = "inline-block w-[5.5rem] shrink-0 border px-1 text-center text-3xs uppercase";
type TranscriptPresentation = ToolCategory | TranscriptEntry["kind"] | "job";

const transcriptTones: Record<TranscriptPresentation, { border: string; label: string; title: string }> = {
  tool: { border: "border-ok/40", label: "text-ok", title: "text-ok" },
  skill: { border: "border-accent/50", label: "text-accent", title: "text-accent" },
  mcp: { border: "border-warn/50", label: "text-warn", title: "text-warn" },
  agent: { border: "border-fg/40", label: "text-fg", title: "text-fg" },
  reasoning: { border: "border-muted/40", label: "text-muted", title: "text-muted" },
  text: { border: "border-line", label: "text-dim", title: "text-fg" },
  prompt: { border: "border-prompt/60 bg-prompt/10", label: "text-prompt", title: "text-prompt" },
  job: { border: "border-accent/50 bg-accent/10", label: "text-accent", title: "text-accent" },
  error: { border: "border-line", label: "text-dim", title: "text-fg" },
};

export function transcriptRowStyle(kind: TranscriptPresentation, error: boolean): { badge: string; title: string } {
  if (error) return { badge: `${badge} border-bad/50 text-bad`, title: "text-bad" };
  const { border, label, title } = transcriptTones[kind];
  return { badge: `${badge} ${border} ${label}`, title };
}

export const toolStatusTone: Record<Extract<TranscriptEntry, { kind: "tool" }>["status"], string> = {
  completed: "text-ok",
  error: "text-bad",
  running: "text-warn",
};

export const option = `my-1.5 block min-h-9 w-full cursor-pointer border border-edge bg-panel-2 px-3 py-1.5 text-left text-md ${motion} enabled:hover:border-accent disabled:cursor-not-allowed disabled:opacity-55`;
export const planBox = "frame my-4 border border-warn/40 bg-panel p-4 [--frame-color:var(--color-warn)]";
export const planTitle = "font-display text-xs font-semibold tracking-[0.16em] text-warn uppercase";
export const questionSet = "mb-2.5 border border-line bg-bg-2 px-3 py-2.5";
