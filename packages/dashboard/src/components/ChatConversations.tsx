import { useMemo, useRef, useState } from "react";
import type { ChatSession } from "../api";
import { type ChatGroup, groupChats, isDone, isPinned, PAGE, visibleChats } from "../chat-groups";
import { conversationTitle } from "../conversation-title";
import { ghostButton } from "../ui";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { ChatSessionStatus } from "./ChatSessionStatus";

export interface ChatMarks {
  pinned?: boolean;
  done?: boolean;
}

interface RowProps {
  session: ChatSession;
  current: boolean;
  disabled: boolean;
  active: boolean;
  onSelect: (id: string) => void;
  onMark: (id: string, marks: ChatMarks) => void;
}

const rowAction = "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs text-dim hover:text-fg focus-visible:outline-2 focus-visible:outline-accent";

function RowAction({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return <button type="button" className={rowAction} aria-label={label} title={label} onClick={onClick}><Icon name={icon} className="size-3.5" /></button>;
}

function ChatRow({ session, current, disabled, active, onSelect, onMark }: RowProps) {
  const pinned = isPinned(session);
  const done = isDone(session);
  const name = conversationTitle(session.title);
  return <li className="group flex min-w-0 items-center gap-0.5 rounded pr-1 hover:bg-panel-2 has-[[aria-current=true]]:bg-accent/10" data-chat-row={session.id}>
    <button type="button" title={session.title} aria-current={current ? "true" : undefined} disabled={disabled} onClick={() => onSelect(session.id)}
      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 px-2 py-1 text-left text-3xs">
      <span className="min-w-0 flex-1 truncate text-fg" data-conversation-title="">{name}</span>
    </button>
    <span className="group-hover:hidden group-focus-within:hidden"><ChatSessionStatus session={session} active={active} /></span>
    <span className="hidden items-center group-hover:flex group-focus-within:flex">
      <RowAction icon={pinned ? "unpin" : "pin"} label={`${pinned ? "Unpin" : "Pin"} ${name}`} onClick={() => onMark(session.id, { pinned: !pinned })} />
      <RowAction icon={done ? "reset" : "check"} label={`${done ? "Track again" : "Mark done"} ${name}`} onClick={() => onMark(session.id, { done: !done })} />
    </span>
  </li>;
}

interface GroupProps extends Omit<RowProps, "session" | "current"> {
  group: ChatGroup;
  current: string | null;
  limit: number;
  open: boolean;
  onMore: () => void;
  onFold: () => void;
}

function ChatGroupSection({ group, current, limit, open, onMore, onFold, ...row }: GroupProps) {
  const id = `chat-group-${group.key.replace(/[^a-z0-9]+/gi, "-")}`;
  const project = group.kind === "project";
  return <section aria-labelledby={id} className="mb-2" data-chat-group={group.kind}>
    <h3 className="m-0">
      <button type="button" id={id} aria-expanded={open} onClick={onFold} title={group.label}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1 px-1 py-0.5 text-left text-3xs text-dim hover:text-fg">
        <Icon name={open ? "down" : "right"} className="size-3" />
        {project && <Icon name={open ? "folderOpen" : "folder"} className="size-3" />}
        <span className="min-w-0 flex-1 truncate">{group.label}</span>
        <span className="shrink-0 font-mono tabular-nums">{group.sessions.length}</span>
      </button>
    </h3>
    {open && <ul className="m-0 list-none p-0">
      {visibleChats(group, limit, current).map((session) => <ChatRow key={session.id} session={session} current={session.id === current} {...row} />)}
    </ul>}
    {open && group.sessions.length > limit && <button type="button" onClick={onMore}
      className="w-full cursor-pointer px-2 py-0.5 text-left text-3xs text-dim hover:text-fg">Show more</button>}
  </section>;
}

interface HistoryProps extends Omit<RowProps, "session" | "current"> {
  sessions: ChatSession[];
  current: string | null;
}

interface Paging {
  limits: Record<string, number>;
  setLimits: (limits: Record<string, number>) => void;
  folded: ReadonlySet<string>;
  setFolded: (folded: ReadonlySet<string>) => void;
}

function ChatHistory({ sessions, current, paging, ...row }: HistoryProps & { paging: Paging }) {
  const groups = useMemo(() => groupChats(sessions), [sessions]);
  const { limits, setLimits, folded, setFolded } = paging;
  const fold = (key: string) => {
    const next = new Set(folded);
    if (!next.delete(key)) next.add(key);
    setFolded(next);
  };
  return <nav aria-label="Conversation history" className="min-h-0 flex-1 overflow-auto p-1">
    {groups.length === 0 && <p className="px-1 text-3xs text-dim">No chats yet.</p>}
    {groups.map((group) => {
      const limit = limits[group.key] ?? PAGE[group.kind];
      return <ChatGroupSection key={group.key} group={group} current={current} limit={limit} open={!folded.has(group.key)}
        onMore={() => setLimits({ ...limits, [group.key]: limit + PAGE[group.kind] * 2 })} onFold={() => fold(group.key)} {...row} />;
    })}
  </nav>;
}

function ResizeHandle({ width, onResize }: { width: number; onResize: (value: number) => void }) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  return <div role="separator" aria-label="Resize conversations" aria-orientation="vertical" aria-valuemin={96} aria-valuemax={352} aria-valuenow={width} tabIndex={0}
    className="absolute inset-y-0 right-0 z-1 w-1.5 cursor-col-resize touch-none hover:bg-accent/40 focus-visible:bg-accent/40"
    onPointerDown={(event) => { drag.current = { id: event.pointerId, x: event.clientX, width: event.currentTarget.parentElement?.getBoundingClientRect().width ?? width }; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); }}
    onPointerMove={(event) => { const start = drag.current; if (start?.id === event.pointerId) onResize(start.width + event.clientX - start.x); }}
    onPointerUp={(event) => { drag.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={(event) => { if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return; event.preventDefault(); onResize(width + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 64 : 16)); }} />;
}

interface Props extends HistoryProps {
  onNew: () => void;
  collapsed: boolean;
  onToggle: () => void;
}

export function ChatConversations({ onNew, collapsed, onToggle, ...history }: Props) {
  const [width, setWidth] = useState(176);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const resize = (value: number) => setWidth(Math.max(96, Math.min(352, value)));
  return <aside aria-label="Arise conversations" style={{ width: collapsed ? 40 : width, maxWidth: "60%" }}
    className="relative flex min-h-0 shrink-0 flex-col border-r border-line">
    <div className="flex shrink-0 items-center gap-1 border-b border-line p-1">
      <IconButton icon={collapsed ? "expand" : "collapse"} label={collapsed ? "Expand conversations" : "Collapse conversations"} aria-expanded={!collapsed} onClick={onToggle} />
      {!collapsed && <span className="truncate text-3xs text-dim">Chats</span>}
    </div>
    {collapsed && <div className="mt-auto border-t border-line p-1"><IconButton icon="plus" label="New chat" disabled={history.disabled} onClick={onNew} /></div>}
    {!collapsed && <>
      <ChatHistory {...history} paging={{ limits, setLimits, folded, setFolded }} />
      <div className="shrink-0 border-t border-line p-2"><button type="button" className={`${ghostButton} w-full`} disabled={history.disabled} onClick={onNew}>New chat</button></div>
      <ResizeHandle width={width} onResize={resize} />
    </>}
  </aside>;
}
