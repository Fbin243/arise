import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ChatMessage } from "../api";
import { chatThread, sideOf } from "../chat-thread";
import { transcriptTurns } from "../transcript";
import { chatTranscriptReader } from "../transcript-query";
import { TranscriptSessionView } from "../TranscriptPanel";
import type { StoredAvatar } from "../agent-avatar";
import { useAgentAvatar } from "../use-agent-avatar";
import { ChatBubble, thread } from "./ChatBubble";
import { Markdown } from "./Markdown";
import { TypingIndicator } from "./TypingIndicator";
import { hint, reason } from "../ui";

const LIVE = 1500;
const IDLE = 5000;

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

function useStickToEnd(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element && count > 0) element.scrollTop = element.scrollHeight;
  }, [count]);
  return ref;
}

export function ChatThread({ id }: { id: string }) {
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
  const scroller = useStickToEnd(items.length + (working ? 1 : 0));
  const error = chat.error ?? transcript.error;
  return <div ref={scroller} aria-live="polite" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-3">
    {error && <p role="alert" className={reason}>{error.message}</p>}
    <ol aria-label="Conversation messages" className={thread}>
      {items.map((item, index) => item.kind === "message"
        ? <Message key={item.key} message={item.message} agent={agent} avatar={avatar} />
        : <li key={item.key} data-chat-turn="" className="min-w-0 list-none overflow-hidden rounded-md border border-line/60">
          <TranscriptSessionView session={item.turn.session} turn={{ ...item.turn, order: index }} active={working && item.turn.id === last} isTail={item.turn.id === last} />
        </li>)}
    </ol>
    {working && <div className="flex items-center gap-2 px-2"><TypingIndicator /><span className={hint}>{agent} is working…</span></div>}
    {session?.status === "closed" && <p className={`${hint} text-center`}>This session is closed. A new message reopens it, or type /new to start another.</p>}
  </div>;
}
