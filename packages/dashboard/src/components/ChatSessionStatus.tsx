import type { ChatSession } from "../api";
import { useNow } from "../pages/QuestBoard";
import { formatDuration } from "../lanes";
import { RunningIndicator } from "./RunningIndicator";

export function ChatSessionStatus({ session, active }: { session: ChatSession; active: boolean }) {
  const working = session.status === "working";
  const now = useNow(working && active);
  const activity = session.activity;
  const end = activity?.finishedAt ?? now;
  return <span className="flex w-full min-w-0 items-center gap-1 text-3xs text-dim" data-chat-status={session.status}>
    {working ? <RunningIndicator compact decorative />
      : <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-dim" />}
    <span className="min-w-0 flex-1 truncate" title={working ? activity?.step ?? "Agent running" : session.status}>
      {working ? activity?.step ?? "Agent running" : session.status}
    </span>
    {activity && <span className="shrink-0 font-mono tabular-nums" aria-label="Turn duration">{formatDuration(Math.max(0, end - activity.startedAt))}</span>}
  </span>;
}
