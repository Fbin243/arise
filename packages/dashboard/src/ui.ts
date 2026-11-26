import type { Lane, TranscriptEntry } from "./api";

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
export const panelFull = "fixed inset-0 z-10 motion-drawer overflow-x-hidden overflow-y-auto bg-bg-2";
export const panelBody = "mx-auto flex min-h-full w-full max-w-6xl flex-col px-5 pb-5 *:shrink-0";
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
  needs_you: "bg-bad",
  working: "bg-accent",
  waiting: "bg-warn",
  ready: "bg-ok",
  cleared: "bg-ok",
};

export const laneText: Record<Lane, string> = {
  needs_you: "text-bad",
  working: "text-accent",
  waiting: "text-warn",
  ready: "text-ok",
  cleared: "text-ok",
};

export const cardEdge: Record<Lane, string> = {
  needs_you: "border-l-bad",
  working: "border-l-accent",
  waiting: "border-l-warn",
  ready: "border-l-ok",
  cleared: "border-l-ok/60",
};

export const stepTone: Record<"done" | "current" | "todo", string> = {
  done: "bg-accent",
  current: "animate-pulse bg-accent",
  todo: "bg-line-2",
};

const pillTones: [string[], string][] = [
  [["working", "idle"], "border-accent/50 text-accent"],
  [["pr_open", "review_pending", "draft", "waiting"], "border-line-2 text-fg"],
  [["cleared", "mergeable", "approved"], "border-ok/50 text-ok"],
  [["needs_input", "ci_failed", "merge_conflict", "changes_requested", "terminated"], "border-bad/50 text-bad"],
  [["awaiting_answers", "awaiting_plan", "awaiting_approval"], "border-warn/50 text-warn"],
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
  const tone = pillTones.find(([statuses]) => statuses.includes(status))?.[1] ?? "border-line-2 text-muted";
  return `inline-flex items-center border px-1.5 py-px font-display text-3xs font-semibold tracking-[0.12em] uppercase transition-colors duration-200 ease-sys ${tone}`;
}

export const errorText = "min-w-0 max-h-64 overflow-y-auto overscroll-contain text-md whitespace-pre-wrap wrap-anywhere text-bad";

export const livePanel = "border border-line bg-bg px-3 py-2 font-mono text-xs";
export const liveLine = "flex items-baseline gap-3 py-0.5";
export const liveAgent = "w-24 shrink-0 text-right wrap-anywhere text-accent";
export const liveText = "min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap";

export const liveTone: Record<"tool" | "text" | "reasoning" | "result" | "step" | "error", string> = {
  tool: "text-ok",
  text: "",
  reasoning: "text-muted italic",
  result: "text-code",
  step: "text-dim",
  error: "text-bad",
};

export const transcriptBox = "border border-line bg-bg px-3 py-2 font-mono text-xs";
export const transcriptEntry = "py-0.75";
export const transcriptPre = "my-1 font-[inherit] wrap-anywhere whitespace-pre-wrap";
export const transcriptSummary = "cursor-pointer";
export const transcriptEmpty = "py-1.5 text-dim";
export const transcriptIoLabel = `${label} mt-1.5 text-3xs`;
export const transcriptToolPre = "my-1 border border-line bg-panel px-2 py-1.5 font-[inherit] wrap-anywhere whitespace-pre-wrap text-code";

export const transcriptEntryTone: Record<TranscriptEntry["kind"], string> = {
  text: "text-fg",
  reasoning: "text-muted italic",
  prompt: "text-dim",
  tool: "",
  error: "text-bad",
};

const badge = "border px-1 text-3xs uppercase";

export const transcriptBadge: Record<"tool" | "skill" | "mcp" | "agent" | "thought" | "prompt", string> = {
  tool: `${badge} border-ok/40 text-ok`,
  skill: `${badge} border-accent/50 text-accent`,
  mcp: `${badge} border-warn/50 text-warn`,
  agent: `${badge} border-fg/40 text-fg`,
  thought: `${badge} border-muted/40 text-muted`,
  prompt: `${badge} border-line text-dim`,
};

export const toolNameTone: Record<"tool" | "skill" | "mcp" | "agent", string> = {
  tool: "text-ok",
  skill: "text-accent",
  mcp: "text-warn",
  agent: "text-fg",
};

export const toolStatusTone: Record<"completed" | "error" | "running", { name: string; mark: string }> = {
  completed: { name: "text-ok", mark: "text-ok" },
  error: { name: "text-bad", mark: "text-bad" },
  running: { name: "text-ok", mark: "text-warn" },
};

export const option = `my-1.5 block min-h-9 w-full cursor-pointer border border-edge bg-panel-2 px-3 py-1.5 text-left text-md ${motion} enabled:hover:border-accent disabled:cursor-not-allowed disabled:opacity-55`;
export const planBox = "frame my-4 border border-warn/40 bg-panel p-4 [--frame-color:var(--color-warn)]";
export const planTitle = "mb-3 font-display text-xs font-semibold tracking-[0.16em] text-warn uppercase";
export const planPre = "border border-line bg-bg p-2.5 text-sm whitespace-pre-wrap";
export const questionSet = "mb-2.5 border border-line bg-bg-2 px-3 py-2.5";
