import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, type ChatMessage } from "../api";
import { CHAT_PAGE, type ChatHistory, cursorOf, emptyHistory, withLatest, withOlder } from "../chat-history";
import { chatThread, currentTurn, sideOf } from "../chat-thread";
import { transcriptTurns } from "../transcript";
import { chatTranscriptReader } from "../transcript-query";
import { TranscriptSessionView } from "../TranscriptPanel";
import type { StoredAvatar } from "../agent-avatar";
import { useAgentAvatar } from "../use-agent-avatar";
import { ChatBubble, thread } from "./ChatBubble";
import { MessageFiles } from "./MessageFiles";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { RunningIndicator } from "./RunningIndicator";
import { TypingIndicator } from "./TypingIndicator";
import { ghostButton, hint, iconButton, reason } from "../ui";

const LIVE = 1500;
const IDLE = 5000;
const NEAR_END = 24;
const NEAR_START = 120;
const viewport = "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 [overflow-anchor:none]";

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
  return <ChatBubble side={sideOf(message.role)} author={authorOf(message, agent)} agent={agent} avatar={avatar} at={message.createdAt} copyText={message.text}>
    {message.role === "agent" ? <Markdown text={message.text} /> : message.text !== "" && <p className="m-0 whitespace-pre-wrap">{message.text}</p>}
    <MessageFiles chatId={message.chatId} files={message.files} />
  </ChatBubble>;
}

interface OlderHistory {
  first: string | undefined;
  load: () => void;
}

function useStartAnchor(scroller: RefObject<HTMLDivElement | null>, older: OlderHistory, pinned: () => boolean) {
  const { first } = older;
  const seen = useRef({ first, height: 0 });
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const previous = seen.current;
    seen.current = { first, height: node.scrollHeight };
    if (previous.first === undefined || previous.first === first) return;
    if (!pinned()) node.scrollTop += node.scrollHeight - previous.height;
    if (node.scrollTop <= NEAR_START) older.load();
  });
  return (node: HTMLElement) => {
    seen.current = { first: seen.current.first, height: node.scrollHeight };
  };
}

function CountFollowingThread({ tail, older, children }: { tail: string | undefined; older: OlderHistory; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const measure = useStartAnchor(ref, older, () => false);
  useEffect(() => {
    const element = ref.current;
    if (element && tail !== undefined) element.scrollTop = element.scrollHeight;
  }, [tail]);
  return <div ref={ref} aria-live="polite" className={`${viewport} space-y-3`} onScroll={(event) => {
    const node = event.currentTarget;
    if (event.target !== node) return;
    measure(node);
    if (node.scrollTop <= NEAR_START) older.load();
  }}>{children}</div>;
}

function endOf(element: HTMLElement) {
  return Math.max(0, element.scrollHeight - element.clientHeight);
}

function PinnedFollowingThread({ older, children }: { older: OlderHistory; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const top = useRef(0);
  const [detached, setDetached] = useState(false);
  const measure = useStartAnchor(scroller, older, () => following.current);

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
      measure(node);
      if (node.scrollTop <= NEAR_START) older.load();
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

function useChatHistory(id: string, latest: readonly ChatMessage[] | undefined) {
  const [state, setState] = useState<{ id: string; history: ChatHistory<ChatMessage> }>(() => ({ id, history: emptyHistory() }));
  let history = state.id === id ? state.history : emptyHistory<ChatMessage>();
  if (latest !== undefined && latest !== history.latest) history = withLatest(history, latest, CHAT_PAGE);
  if (history !== state.history) setState({ id, history });
  const inflight = useRef(false);
  const older = useMutation({
    mutationFn: (before: number) => api.chat(id, { before, limit: CHAT_PAGE }),
    onSuccess: (page) => {
      inflight.current = false;
      setState((current) => current.id === id
        ? { id, history: withOlder(current.history, page.messages, CHAT_PAGE) }
        : current);
    },
    onError: () => { inflight.current = false; },
  });
  const fetchBefore = () => {
    const before = cursorOf(history);
    if (before === undefined || inflight.current) return;
    inflight.current = true;
    older.mutate(before);
  };
  const load = () => {
    if (!older.isError) fetchBefore();
  };
  return { history, load, retry: fetchBefore, loading: older.isPending, error: older.error };
}

function HistoryStart({ history, loading, error, retry }: {
  history: ChatHistory<ChatMessage>; loading: boolean; error: Error | null; retry: () => void;
}) {
  if (loading) return <div className="flex justify-center py-1"><RunningIndicator label="Loading older messages" /></div>;
  if (history.complete) return history.older > 0 ? <p className={`${hint} text-center`}>Start of conversation</p> : null;
  if (history.messages.length === 0) return null;
  return <div className="flex flex-col items-center gap-1">
    {error && <p role="alert" className={reason}>{error.message}</p>}
    <button type="button" className={ghostButton} onClick={retry}>Load older messages</button>
  </div>;
}

export function ChatThread({ id, showNewCommand = false, followWhilePinned = false }: {
  id: string; showNewCommand?: boolean; followWhilePinned?: boolean;
}) {
  const chat = useQuery({
    queryKey: ["chat", id],
    queryFn: () => api.chat(id, { limit: CHAT_PAGE }),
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
  const past = useChatHistory(id, chat.data?.messages);
  const turns = useMemo(() => transcriptTurns(transcript.data?.sessions ?? []), [transcript.data]);
  const items = useMemo(() => chatThread(past.history.messages, turns), [past.history.messages, turns]);
  const last = turns.at(-1)?.id;
  const current = useMemo(() => currentTurn(items), [items]);
  const error = chat.error ?? transcript.error;
  const older = { first: items[0]?.key, load: past.load };
  const children = <>
    <HistoryStart history={past.history} loading={past.loading} error={past.error} retry={past.retry} />
    {error && <p role="alert" className={reason}>{error.message}</p>}
    <ol aria-label="Conversation messages" className={thread}>
      {items.map((item, index) => item.kind === "message"
        ? <Message key={item.key} message={item.message} agent={agent} avatar={avatar} />
        : <li key={item.key} data-chat-turn="" className="min-w-0 list-none overflow-hidden rounded-md border border-line/60">
          <TranscriptSessionView session={item.turn.session} turn={{ ...item.turn, order: index }} active={working && item.turn.id === current} isTail={item.turn.id === last} />
        </li>)}
    </ol>
    {working && <div className="flex items-center gap-2 px-2"><TypingIndicator /><span className={hint}>{agent} is working…</span></div>}
    {session?.status === "closed" && <p className={`${hint} text-center`}>This session is closed. A new message reopens it{showNewCommand ? ", or type /new to start another." : "."}</p>}
  </>;
  return followWhilePinned
    ? <PinnedFollowingThread key={id} older={older}>{children}</PinnedFollowingThread>
    : <CountFollowingThread tail={items.length === 0 ? undefined : `${past.history.messages.at(-1)?.id}:${last}:${working}`} older={older}>{children}</CountFollowingThread>;
}
