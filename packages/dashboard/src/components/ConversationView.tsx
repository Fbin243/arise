import { memo, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { unwrap } from "@arise/client";
import { api, http } from "../api";
import { CONVERSATION_STEP, conversationAgent } from "../chat-commands";
import { awaitingReply, conversationEntries, type ThreadEntry } from "../conversation-thread";
import { questDetailOptions } from "../quest-queries";
import type { StoredAvatar } from "../agent-avatar";
import { useAgentAvatar } from "../use-agent-avatar";
import { ChatBubble, thread } from "./ChatBubble";
import { Markdown } from "./Markdown";
import { TypingIndicator } from "./TypingIndicator";
import { hint, reason } from "../ui";

const LIVE = 2500;

function authorOf(entry: ThreadEntry, agent: string): string {
  if (entry.side === "user") return "You";
  if (entry.side === "error") return "Error";
  if (entry.side === "system") return "Applied";
  return agent;
}

const Entries = memo(function Entries({ entries, agent, avatar }: { entries: ThreadEntry[]; agent: string; avatar: StoredAvatar | null }) {
  return <ol aria-label="Conversation messages" className={thread}>
    {entries.map((entry) => <ChatBubble key={entry.id} side={entry.side} author={authorOf(entry, agent)} agent={agent} avatar={avatar}>
      {entry.markdown ? <Markdown text={entry.text} /> : <p className="m-0 whitespace-pre-wrap">{entry.text}</p>}
    </ChatBubble>)}
  </ol>;
});

function useStickToEnd(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [count]);
  return ref;
}

export function isClosed(lane: string): boolean {
  return lane === "done" || lane === "terminated";
}

export function ConversationView({ id }: { id: string }) {
  const detail = useQuery({ ...questDetailOptions(id), refetchInterval: (query) => (query.state.data && isClosed(query.state.data.lane) ? false : LIVE) });
  const quest = detail.data;
  const closed = quest ? isClosed(quest.lane) : false;
  const step = quest?.steps.find((item) => item.id === CONVERSATION_STEP);
  const chat = useQuery({
    queryKey: ["step-chat", id, CONVERSATION_STEP],
    queryFn: () => unwrap(http().api.quests[":id"].chat.$get({ param: { id }, query: { step: CONVERSATION_STEP } })),
    enabled: step !== undefined && step.status !== "pending",
    refetchInterval: closed ? false : LIVE,
  });
  const reference = step?.status === "success" ? step.outputFile?.reference : undefined;
  const output = useQuery({
    queryKey: ["step-output", id, CONVERSATION_STEP, reference],
    queryFn: () => api.stepOutput(id, CONVERSATION_STEP),
    enabled: reference !== undefined,
    staleTime: Infinity,
  });
  const agent = (quest && conversationAgent(quest.facts)) ?? "Agent";
  const avatar = useAgentAvatar(agent);
  const items = useMemo(() => chat.data?.items ?? [], [chat.data?.items]);
  const entries = useMemo(
    () => (quest ? conversationEntries(quest.prompt, step, output.data?.text, items) : []),
    [quest, step, output.data?.text, items],
  );
  const waiting = quest ? awaitingReply(step, items, closed) : false;
  const scroller = useStickToEnd(entries.length + (waiting ? 1 : 0));
  const error = detail.error ?? chat.error;
  return <div ref={scroller} aria-live="polite" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-3">
    {error && <p role="alert" className={reason}>{error.message}</p>}
    {quest && <Entries entries={entries} agent={agent} avatar={avatar} />}
    {waiting && <div className="flex items-center gap-2 px-2"><TypingIndicator /><span className={hint}>{agent} is replying…</span></div>}
    {closed && <p className={`${hint} text-center`}>This session has ended. Type a message or /new to start another.</p>}
  </div>;
}
