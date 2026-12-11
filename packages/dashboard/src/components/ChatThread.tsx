import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ChatMessage } from "../api";
import { chatThread, sideOf } from "../chat-thread";
import { transcriptTurns } from "../transcript";
import { chatTranscriptReader } from "../transcript-query";
import { TranscriptSessionView } from "../TranscriptPanel";
import type { StoredAvatar } from "../agent-avatar";
import { useAgentAvatar } from "../use-agent-avatar";
import { ChatBubble, thread } from "./ChatBubble";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { TypingIndicator } from "./TypingIndicator";
import { hint, iconButton, reason } from "../ui";

const LIVE = 1500;
const IDLE = 5000;
const NEAR_END = 24;
const viewport = "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3";

function authorOf(message: ChatMessage, agent: string): string {
  switch (message.role) {
    case "user":
      return "You";
    case "error":
      return "Error";
    case "system":
      return "Arise";
    default:
      return agent;
  }
}

function Message({ message, agent, avatar }: { message: ChatMessage; agent: string; avatar: StoredAvatar | null }) {
  return <ChatBubble side={sideOf(message.role)} author={authorOf(message, agent)} agent={agent} avatar={avatar}>
    {message.role === "agent" ? <Markdown text={message.text} /> : <p className="m-0 whitespace-pre-wrap">{message.text}</p>}
  </ChatBubble>;
}

function CountFollowingThread({ count, children }: { count: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element && count > 0) element.scrollTop = element.scrollHeight;
  }, [count]);
  return <div ref={ref} aria-live="polite" className={`${viewport} space-y-3`}>{children}</div>;
}

function endOf(element: HTMLElement) {
  return Math.max(0, element.scrollHeight - element.clientHeight);
}

function PinnedFollowingThread({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const top = useRef(0);
  const [detached, setDetached] = useState(false);

  useLayoutEffect(() => {
    const node = scroller.current;
    const body = content.current;
    if (!node || !body) return;
    const follow = () => {
      if (!following.current) return;
      node.scrollTop = endOf(node);
      top.current = node.scrollTop;
    };
    follow();
    const observer = typeof window.ResizeObserver === "undefined" ? undefined : new window.ResizeObserver(follow);
    observer?.observe(body);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);

  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div ref={scroller} role="region" aria-label="Conversation" aria-live="polite" tabIndex={0} className={viewport} onScroll={(event) => {
      const node = event.currentTarget;
      if (event.target !== node || node.scrollTop === top.current) return;
      top.current = node.scrollTop;
      const next = endOf(node) - node.scrollTop <= NEAR_END;
      if (next === following.current) return;
      following.current = next;
      setDetached(!next);
    }}>
      <div ref={content} className="space-y-3">{children}</div>
    </div>
    {detached && <button type="button" aria-label="Jump to latest" data-tooltip=""
      className={`${iconButton} absolute right-5 bottom-3 z-10 grid size-9 place-items-center rounded-full border border-line bg-bg-2 shadow-lg`}
      onMouseDown={(event) => { if (event.button === 0) event.preventDefault(); }}
      onClick={(event) => {
        const node = scroller.current;
        if (!node) return;
        following.current = true;
        node.scrollTop = endOf(node);
        top.current = node.scrollTop;
        if (document.activeElement === event.currentTarget) node.focus({ preventScroll: true });
        setDetached(false);
      }}>
      <Icon name="arrowDown" />
    </button>}
  </div>;
}

export function ChatThread({ id, showNewCommand = false, followWhilePinned = false }: {
  id: string; showNewCommand?: boolean; followWhilePinned?: boolean;
}) {
  const chat = useQuery({
    queryKey: ["chat", id],
    queryFn: () => api.chat(id),
    refetchInterval: (query) => (query.state.data?.chat.status === "working" ? LIVE : IDLE),
  });
  const session = chat.data?.chat;
  const working = session?.status === "working";
  const read = useMemo(() => chatTranscriptReader(id), [id]);
  const transcript = useQuery({
    queryKey: ["chat-transcript", id],
    queryFn: read,
    enabled: Boolean(session?.sessionId),
    refetchInterval: working ? LIVE : IDLE,
  });
  const agent = session?.agent ?? "Agent";
  const avatar = useAgentAvatar(agent);
  const turns = useMemo(() => transcriptTurns(transcript.data?.sessions ?? []), [transcript.data]);
  const items = useMemo(() => chatThread(chat.data?.messages ?? [], turns), [chat.data?.messages, turns]);
  const last = turns.at(-1)?.id;
  const error = chat.error ?? transcript.error;
  const children = <>
    {error && <p role="alert" className={reason}>{error.message}</p>}
    <ol aria-label="Conversation messages" className={thread}>
      {items.map((item, index) => item.kind === "message"
        ? <Message key={item.key} message={item.message} agent={agent} avatar={avatar} />
        : <li key={item.key} data-chat-turn="" className="chat-log-turn min-w-0 list-none overflow-x-auto rounded-md border border-line/60">
          <TranscriptSessionView session={item.turn.session} turn={{ ...item.turn, order: index }} active={working && item.turn.id === last} isTail={item.turn.id === last} />
        </li>)}
    </ol>
    {working && <div className="flex items-center gap-2 px-2"><TypingIndicator /><span className={hint}>{agent} is working…</span></div>}
    {session?.status === "closed" && <p className={`${hint} text-center`}>This session is closed. A new message reopens it{showNewCommand ? ", or type /new to start another." : "."}</p>}
  </>;
  return followWhilePinned
    ? <PinnedFollowingThread key={id}>{children}</PinnedFollowingThread>
    : <CountFollowingThread count={items.length + (working ? 1 : 0)}>{children}</CountFollowingThread>;
}
