import type { ChatSession } from "../api";
import { isDone, isPinned } from "../chat-groups";
import { useNow } from "../pages/QuestBoard";
import { formatDuration } from "../lanes";
import { Icon } from "./Icon";
import { RunningIndicator } from "./RunningIndicator";

function idleLabel(session: ChatSession): string {
  if (isPinned(session)) return `Pinned · ${session.status}`;
  if (isDone(session)) return `Done · ${session.status}`;
  return session.status;
}

export function ChatSessionStatus({ session, active }: { session: ChatSession; active: boolean }) {
  const working = session.status === "working";
  const now = useNow(working && active);
  const activity = session.activity;
  const duration = activity ? formatDuration(Math.max(0, (activity.finishedAt ?? now) - activity.startedAt)) : null;
  const step = activity?.step ?? "Agent running";
  const label = working ? [step, duration].filter((part) => part !== null).join(" · ") : idleLabel(session);
  return <span className="flex shrink-0 items-center text-dim" data-chat-status={session.status} data-turn-duration={duration ?? undefined} title={label}>
    {working && <RunningIndicator compact decorative />}
    {!working && isPinned(session) && <Icon name="pin" className="size-3" />}
    {!working && !isPinned(session) && isDone(session) && <Icon name="check" className="size-3" />}
    <span className="sr-only">{label}</span>
  </span>;
}
