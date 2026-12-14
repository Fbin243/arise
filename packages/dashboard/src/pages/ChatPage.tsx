import { type ReactNode, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ChatSession } from "../api";
import { CHAT_COMMANDS, type ChatCommand, parseChatCommand } from "../chat-commands";
import { encodeFiles } from "../chat-files";
import { AttachButton, AttachmentChips, DropOverlay, useChatAttachments } from "../components/ChatAttachments";
import { ChatThread } from "../components/ChatThread";
import { Dropdown } from "../components/Dropdown";
import { EmptyState } from "../components/EmptyState";
import { PageLayout, PageTitle } from "../components/Page";
import { PromptArea } from "../components/PromptArea";
import { timeAgo } from "../lanes";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { hint, reason, surface } from "../ui";

const DEFAULT_AGENT = "arise";
const HELP = CHAT_COMMANDS.map((command) => `${command.usage}  ${command.summary}`).join("\n");

type Notice = { tone: "info" | "error"; text: string } | null;

const statusMark: Record<ChatSession["status"], string> = {
  working: "bg-accent",
  idle: "bg-ok",
  closed: "bg-line",
};

function SessionList({ sessions, current }: { sessions: ChatSession[]; current: string | null }) {
  const now = Date.now();
  if (sessions.length === 0) return <p className={`${hint} p-3`}>No sessions yet. Send a message to start one.</p>;
  return <ul aria-label="Chat sessions" className="m-0 grid list-none gap-1 p-2">
    {sessions.map((session) => <li key={session.id}>
      <button type="button" aria-current={session.id === current ? "true" : undefined}
        onClick={() => navigate("chat", session.id)}
        className={`grid w-full gap-0.5 rounded-md px-2.5 py-2 text-left ${session.id === current ? "bg-accent/15" : "hover:bg-panel-2"}`}>
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${statusMark[session.status]}`} />
          <span className="truncate text-sm">{session.title}</span>
        </span>
        <span className="truncate text-xs text-muted">
          {[session.agent, session.status, session.questId ? `quest ${session.questId.slice(0, 8)}` : null, timeAgo(session.updatedAt, now)].filter(Boolean).join(" · ")}
        </span>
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
  current: ChatSession | null;
  agent: string;
  setAgent: (agent: string) => void;
  setNotice: (notice: Notice) => void;
}

function useChatActions({ current, agent, setAgent, setNotice }: Actions) {
  const client = useQueryClient();
  const refresh = (id: string) => Promise.all([
    client.invalidateQueries({ queryKey: ["chats"] }),
    client.invalidateQueries({ queryKey: ["chat", id] }),
  ]);
  const start = async (text: string, files: File[]) => {
    const { id } = await api.createChat(agent, text, undefined, await encodeFiles(files));
    await refresh(id);
    navigate("chat", id);
  };
  const send = async (text: string, files: File[]) => {
    if (!current) return start(text, files);
    await api.sendChat(current.id, text, await encodeFiles(files));
    await refresh(current.id);
  };
  const onOpen = async (action: (id: string) => Promise<unknown>, done: string) => {
    if (!current || current.status === "closed") return setNotice({ tone: "error", text: "No open session." });
    await action(current.id);
    await refresh(current.id);
    setNotice({ tone: "info", text: done });
  };
  const remove = async () => {
    if (!current) return setNotice({ tone: "error", text: "No session selected." });
    await api.deleteChat(current.id);
    await client.invalidateQueries({ queryKey: ["chats"] });
    navigate("chat", null);
    setNotice({ tone: "info", text: "Session deleted." });
  };
  return async (command: ChatCommand, files: File[]) => {
    setNotice(null);
    switch (command.kind) {
      case "message":
        return send(command.text, files);
      case "new":
        if (command.text) return start(command.text, files);
        navigate("chat", null);
        return setNotice({ tone: "info", text: `New session with ${agent}. Type your first message.` });
      case "stop":
        return onOpen(api.stopChat, "Session stopped.");
      case "interrupt":
        return onOpen(api.interruptChat, "Interrupted the current turn.");
      case "delete":
        return remove();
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

interface ComposerProps {
  run: ReturnType<typeof useChatActions>;
  agent: string;
  options: { value: string; label: string }[];
  setAgent: (agent: string) => void;
}

interface Submission {
  text: string;
  command: ChatCommand;
  files: File[];
}

function Composer({ run, agent, options, setAgent, attachments }: ComposerProps & { attachments: ReturnType<typeof useChatAttachments> }) {
  const [text, setText] = useState("");
  const mutation = useMutation({
    mutationFn: ({ command, files }: Submission) => run(command, files),
    onSuccess: (_, submitted) => {
      if (submitted.files.length > 0) attachments.clear(submitted.files);
      setText((draft) => draft === submitted.text ? "" : draft);
    },
  });
  const hasFiles = attachments.files.length > 0;
  const submit = () => {
    if (mutation.isPending || (!text.trim() && !hasFiles)) return;
    const command = parseChatCommand(text);
    const sendsMessage = command.kind === "message" || (command.kind === "new" && command.text !== "");
    const files = sendsMessage ? attachments.files.map((item) => item.file) : [];
    mutation.mutate({ text, command, files });
  };
  return <form className="grid gap-2 border-t border-line p-3" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    {mutation.error && <p role="alert" className={reason}>{mutation.error.message}</p>}
    {attachments.error && <p role="alert" className={`${reason} text-bad`}>{attachments.error}</p>}
    <AttachmentChips files={attachments.files} remove={attachments.remove} />
    <PromptArea label="Message or command" placeholder="Message, or /help for commands" value={text} onChange={setText} rows={2} className="min-h-12" submitDisabled={mutation.isPending} allowEmpty={hasFiles} />
    <div className="flex flex-wrap items-center gap-2">
      <AttachButton add={attachments.add} />
      <Dropdown label="Agent for new sessions" value={agent} options={options} onChange={setAgent} className="w-48" />
      <span className={`${hint} flex-1`}>Enter to send · Shift + Enter for a new line.</span>
    </div>
  </form>;
}

function Conversation({ children, ...composer }: ComposerProps & { children: ReactNode }) {
  const attachments = useChatAttachments();
  return <section aria-label="Conversation" className={`${surface} relative isolate flex max-h-[75vh] min-h-0 flex-col`} {...attachments.drop}>
    {children}
    <Composer {...composer} attachments={attachments} />
    <DropOverlay visible={attachments.dragging} />
  </section>;
}

export function ChatPage({ route }: { route: Route }) {
  const { scope } = useScope();
  const chats = useQuery({ queryKey: ["chats"], queryFn: () => api.chats(), refetchInterval: 3000 });
  const sessions = chats.data?.items ?? [];
  const current = sessions.find((session) => session.id === route.id) ?? null;
  const [agent, setAgent] = useState(DEFAULT_AGENT);
  const [notice, setNotice] = useState<Notice>(null);
  const options = useAgentOptions(scope.repo, agent);
  const run = useChatActions({ current, agent, setAgent, setNotice });
  return <PageLayout>
    <PageTitle title="Chat" blurb="Talk to an agent in a long-lived session and follow its reasoning and tool calls. Type /help for commands." />
    <div className="grid min-h-[32rem] gap-3 md:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label="Sessions" className={`${surface} max-h-[75vh] overflow-y-auto`}><SessionList sessions={sessions} current={route.id} /></nav>
      <Conversation run={run} agent={agent} options={options} setAgent={setAgent}>
        {route.id ? <ChatThread key={route.id} id={route.id} showNewCommand /> : <div className="flex-1 p-6"><EmptyState title="New session" hint={`Your first message starts a session with ${agent}.`} /></div>}
        {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={`m-0 whitespace-pre-wrap px-3 py-2 text-sm ${notice.tone === "error" ? "text-bad" : "text-muted"}`}>{notice.text}</p>}
      </Conversation>
    </div>
  </PageLayout>;
}
