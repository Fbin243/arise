import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "@arise/client";
import { api, http, type Quest } from "../api";
import {
  CHAT_COMMANDS,
  CONVERSATION_AGENT_FACT,
  CONVERSATION_PIPELINE,
  CONVERSATION_STEP,
  conversationAgent,
  conversationsOf,
  parseChatCommand,
} from "../chat-commands";
import { ConversationView, isClosed } from "../components/ConversationView";
import { Dropdown } from "../components/Dropdown";
import { EmptyState } from "../components/EmptyState";
import { PageLayout, PageTitle } from "../components/Page";
import { PromptArea } from "../components/PromptArea";
import { timeAgo } from "../lanes";
import { questListOptions, useQuestFallback } from "../quest-queries";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { hint, laneMark, primaryButton, reason, surface } from "../ui";

const DEFAULT_AGENT = "arise";
const HELP = CHAT_COMMANDS.map((command) => `${command.usage}  ${command.summary}`).join("\n");

type Notice = { tone: "info" | "error"; text: string } | null;

function SessionList({ sessions, current }: { sessions: Quest[]; current: string | null }) {
  const now = Date.now();
  if (sessions.length === 0) return <p className={`${hint} p-3`}>No sessions yet. Send a message to start one.</p>;
  return <ul aria-label="Chat sessions" className="m-0 grid list-none gap-1 p-2">
    {sessions.map((session) => <li key={session.id}>
      <button type="button" aria-current={session.id === current ? "true" : undefined}
        onClick={() => navigate("chat", session.id)}
        className={`grid w-full gap-0.5 rounded-md px-2.5 py-2 text-left ${session.id === current ? "bg-accent/15" : "hover:bg-panel-2"}`}>
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${laneMark[session.lane]}`} />
          <span className="truncate text-sm">{session.title}</span>
        </span>
        <span className="truncate text-xs text-muted">{conversationAgent(session.facts)} · {session.status} · {timeAgo(session.createdAt, now)}</span>
      </button>
    </li>)}
  </ul>;
}

function useAgentOptions(repo: string | null, agent: string) {
  const agents = useQuery({ queryKey: ["registry", "list", "agents", repo], queryFn: () => api.registryList("agents", repo) });
  return useMemo(() => {
    const ids = (agents.data?.items ?? []).filter((item) => item.enabled).map((item) => item.id);
    return [...new Set([agent, ...ids])].map((id) => ({ value: id, label: id }));
  }, [agents.data, agent]);
}

interface Actions {
  current: Quest | null;
  agent: string;
  setAgent: (agent: string) => void;
  setNotice: (notice: Notice) => void;
}

function useChatActions({ current, agent, setAgent, setNotice }: Actions) {
  const client = useQueryClient();
  const { scope } = useScope();
  const refresh = (id: string) => Promise.all([
    client.invalidateQueries({ queryKey: ["quests"] }),
    client.invalidateQueries({ queryKey: ["quest", id] }),
    client.invalidateQueries({ queryKey: ["step-chat", id] }),
  ]);
  const start = async (text: string) => {
    const { id } = await api.start(scope.repo ?? undefined, text, { pipeline: CONVERSATION_PIPELINE, facts: { [CONVERSATION_AGENT_FACT]: agent } });
    await refresh(id);
    navigate("chat", id);
  };
  const live = current && !isClosed(current.lane) ? current : null;
  const send = async (text: string) => {
    if (!live) return start(text);
    await unwrap(http().api.quests[":id"].chat.$post({ param: { id: live.id }, json: { step: CONVERSATION_STEP, text } }));
    await refresh(live.id);
  };
  const onCurrent = async (action: (id: string) => Promise<unknown>, done: string) => {
    if (!live) return setNotice({ tone: "error", text: "No open session." });
    await action(live.id);
    await refresh(live.id);
    setNotice({ tone: "info", text: done });
  };
  return async (input: string) => {
    const command = parseChatCommand(input);
    setNotice(null);
    switch (command.kind) {
      case "message":
        return send(command.text);
      case "new":
        if (command.text) return start(command.text);
        navigate("chat", null);
        return setNotice({ tone: "info", text: `New session with ${agent}. Type your first message.` });
      case "stop":
        return onCurrent(api.stop, "Session stopped.");
      case "interrupt":
        return onCurrent(api.interrupt, "Interrupted the current turn.");
      case "agent":
        setAgent(command.agent);
        return setNotice({ tone: "info", text: `New sessions will use ${command.agent}.` });
      case "help":
        return setNotice({ tone: "info", text: HELP });
      case "invalid":
        return setNotice({ tone: "error", text: command.error });
    }
  };
}

function Composer({ run, agent, options, setAgent }: {
  run: (input: string) => Promise<unknown>; agent: string; options: { value: string; label: string }[]; setAgent: (agent: string) => void;
}) {
  const [text, setText] = useState("");
  const mutation = useMutation({ mutationFn: run, onSuccess: () => setText("") });
  return <form className="grid gap-2 border-t border-line p-3" onSubmit={(event) => { event.preventDefault(); if (text.trim()) mutation.mutate(text); }}>
    {mutation.error && <p role="alert" className={reason}>{mutation.error.message}</p>}
    <PromptArea label="Message or command" placeholder="Message, or /help for commands" value={text} onChange={setText} rows={2} className="min-h-12" />
    <div className="flex flex-wrap items-center gap-2">
      <Dropdown label="Agent for new sessions" value={agent} options={options} onChange={setAgent} className="w-48" />
      <span className={`${hint} flex-1`}>Ctrl or Cmd + Enter to send.</span>
      <button type="submit" className={primaryButton} disabled={mutation.isPending || !text.trim()}>Send</button>
    </div>
  </form>;
}

export function ChatPage({ route }: { route: Route }) {
  const { scope } = useScope();
  const quests = useQuery({ ...questListOptions, ...useQuestFallback() });
  const sessions = useMemo(() => conversationsOf(quests.data ?? []), [quests.data]);
  const current = sessions.find((session) => session.id === route.id) ?? null;
  const [agent, setAgent] = useState(DEFAULT_AGENT);
  const [notice, setNotice] = useState<Notice>(null);
  const options = useAgentOptions(scope.repo, agent);
  const run = useChatActions({ current, agent, setAgent, setNotice });
  return <PageLayout>
    <PageTitle title="Chat" blurb="Talk to an agent in a long-lived session. Type /help for commands: /new, /stop, /interrupt, /agent." />
    <div className="grid min-h-[32rem] gap-3 md:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label="Sessions" className={`${surface} max-h-[70vh] overflow-y-auto`}><SessionList sessions={sessions} current={route.id} /></nav>
      <section aria-label="Conversation" className={`${surface} flex max-h-[70vh] min-h-0 flex-col`}>
        {route.id ? <ConversationView key={route.id} id={route.id} /> : <div className="flex-1 p-6"><EmptyState title="New session" hint={`Your first message starts a session with ${agent}.`} /></div>}
        {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={`m-0 whitespace-pre-wrap px-3 py-2 text-sm ${notice.tone === "error" ? "text-bad" : "text-muted"}`}>{notice.text}</p>}
        <Composer run={run} agent={agent} options={options} setAgent={setAgent} />
      </section>
    </div>
  </PageLayout>;
}
