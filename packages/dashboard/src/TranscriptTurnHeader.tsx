import { useContext } from "react";
import type { TranscriptEntry } from "./api";
import { formatDateTime, formatTime } from "./time";
import type { TranscriptTurn, TurnTrigger } from "./transcript";
import { BackgroundJobs, JobChip } from "./TranscriptEntryView";
import { transcriptChip } from "./ui";

export function turnSubject(turn: TranscriptTurn): string {
  const { agent, title } = turn.session;
  const prefix = `${agent}:`;
  const trimmed = title.trim();
  const name = trimmed.toLowerCase() === agent.toLowerCase() ? "" : trimmed;
  return agent && name.toLowerCase().startsWith(prefix.toLowerCase()) ? name.slice(prefix.length).trim() : name;
}

export function groupLabel(turn: TranscriptTurn, sessionId: string): string {
  return [turn.session.agent, turnSubject(turn), sessionId, `Session ${turn.sessionNumber}`, `Turn ${turn.turnNumber}`, formatDateTime(turn.started)].filter(Boolean).join(" · ");
}

const triggerLabel: Record<Exclude<TurnTrigger["kind"], "background">, { text: string; tone: string }> = {
  start: { text: "resume", tone: "border-line text-dim" },
  step: { text: "step", tone: "border-accent/50 text-accent" },
  prompt: { text: "prompt", tone: "border-prompt/60 text-prompt" },
};

function Trigger({ trigger }: { trigger: TurnTrigger }) {
  const jobs = useContext(BackgroundJobs);
  if (trigger.kind === "background") {
    const { result } = trigger;
    return (
      <span data-turn-trigger="background" title="Woken by a finished background job" className="shrink-0">
        <JobChip prefix="↻" id={result.id} job={jobs.get(result.id) ?? { id: result.id, launched: 0, finished: 1, state: result.state, exitCode: result.exitCode }} />
      </span>
    );
  }
  const { text, tone } = triggerLabel[trigger.kind];
  return <span data-turn-trigger={trigger.kind} className={`${transcriptChip} uppercase ${tone}`}>{text}</span>;
}

function counts(entries: readonly TranscriptEntry[]) {
  let tools = 0;
  let errors = 0;
  for (const entry of entries) {
    if (entry.kind === "tool") tools++;
    if (entry.kind === "error" || (entry.kind === "tool" && entry.status === "error")) errors++;
  }
  return { tools, errors };
}

export function TurnHeader({ turn, entries, compact = false }: { turn: TranscriptTurn & { order: number }; entries: readonly TranscriptEntry[]; compact?: boolean }) {
  const subject = turnSubject(turn);
  const { tools, errors } = counts(entries);
  return (
    <>
      {!compact && <span className="w-9 shrink-0 font-mono text-xs text-dim">#{turn.order}</span>}
      <span className={compact ? "min-w-0 truncate" : "min-w-24 flex-1 truncate"}>
        <span className="text-accent">{turn.session.agent}</span>
        {!compact && subject && <span className="text-muted"> · {subject}</span>}
      </span>
      <Trigger trigger={turn.trigger} />
      {errors > 0 && <span className={`${transcriptChip} border-bad/50 text-bad`}>{errors} failed</span>}
      <span className={compact ? "shrink-0 text-dim" : "hidden shrink-0 text-3xs text-dim @2xl:inline"}>{tools} tools · {entries.length} entries</span>
      {!compact && <span title={formatDateTime(turn.started)} className="hidden shrink-0 text-3xs text-dim @md:inline">{formatTime(turn.started)}</span>}
    </>
  );
}
