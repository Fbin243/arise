import { useRef, useState } from "react";
import type { ChatSession } from "../api";
import { conversationTitle } from "../conversation-title";
import { ghostButton } from "../ui";
import { IconButton } from "./IconButton";
import { ChatSessionStatus } from "./ChatSessionStatus";

export function ChatConversations({ sessions, current, disabled, onSelect, onNew, collapsed, onToggle, active }: {
  sessions: ChatSession[]; current: string | null; disabled: boolean; onSelect: (id: string) => void; onNew: () => void;
  collapsed: boolean; onToggle: () => void;
  active: boolean;
}) {
  const [limit, setLimit] = useState(50);
  const [width, setWidth] = useState(176);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const visible = sessions.filter((session, index) => index < limit || session.id === current);
  const resize = (value: number) => setWidth(Math.max(96, Math.min(352, value)));
  return <aside aria-label="Arise conversations" style={{ width: collapsed ? 40 : width, maxWidth: "60%" }}
    className="relative flex min-h-0 shrink-0 flex-col border-r border-line">
    <div className="flex shrink-0 items-center gap-1 border-b border-line p-1">
      <IconButton icon={collapsed ? "expand" : "collapse"} label={collapsed ? "Expand conversations" : "Collapse conversations"} aria-expanded={!collapsed} onClick={onToggle} />
      {!collapsed && <span className="truncate text-3xs text-dim">Conversations</span>}
    </div>
    {collapsed && <div className="mt-auto border-t border-line p-1"><IconButton icon="plus" label="New chat" disabled={disabled} onClick={onNew} /></div>}
    {!collapsed && <><nav aria-label="Conversation history" className="min-h-0 flex-1 overflow-auto p-1">
      {visible.map((session) => <button key={session.id} type="button" title={session.title} aria-current={session.id === current ? "true" : undefined}
        disabled={disabled} onClick={() => onSelect(session.id)}
        className="mb-1 flex w-full min-w-0 flex-col gap-1 rounded px-2 py-2 text-left text-3xs hover:bg-bg-3 aria-[current=true]:bg-bg-3">
        <span className="w-full truncate text-fg" data-conversation-title="">{conversationTitle(session.title)}</span>
        <ChatSessionStatus session={session} active={active} />
      </button>)}
      {sessions.length > limit && <button type="button" className={ghostButton} onClick={() => setLimit(limit + 50)}>Older chats</button>}
    </nav>
    <div className="shrink-0 border-t border-line p-2"><button type="button" className={`${ghostButton} w-full`} disabled={disabled} onClick={onNew}>New chat</button></div>
    <div role="separator" aria-label="Resize conversations" aria-orientation="vertical" aria-valuemin={96} aria-valuemax={352} aria-valuenow={width} tabIndex={0}
      className="absolute inset-y-0 right-0 z-1 w-1.5 cursor-col-resize touch-none hover:bg-accent/40 focus-visible:bg-accent/40"
      onPointerDown={(event) => { drag.current = { id: event.pointerId, x: event.clientX, width: event.currentTarget.parentElement?.getBoundingClientRect().width ?? width }; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); }}
      onPointerMove={(event) => { const start = drag.current; if (start?.id === event.pointerId) resize(start.width + event.clientX - start.x); }}
      onPointerUp={(event) => { drag.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={(event) => { if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return; event.preventDefault(); resize(width + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 64 : 16)); }} />
    </>}
  </aside>;
}
