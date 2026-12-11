import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ChatSession } from "../api";
import { encodeFiles } from "../chat-files";
import { buildHash } from "../router";
import { ChatThread } from "./ChatThread";
import { hint, reason } from "../ui";
import { type ChatMarks, ChatConversations } from "./ChatConversations";
import { QuestChatComposer, type QuestChatNotice } from "./QuestChatComposer";

interface Selection {
  id: string | null | undefined;
  questId: string | undefined;
}

function useConversation(questId: string | undefined, active: boolean) {
  const client = useQueryClient();
  const [selection, setSelection] = useState<Selection>({ id: undefined, questId });
  const chats = useQuery({
    queryKey: ["chats"],
    queryFn: () => api.chats(),
    enabled: active,
    refetchInterval: active ? 5000 : false,
  });
  const sessions = (chats.data?.items ?? []).filter((session) => session.agent === "arise");
  const scoped = sessions.filter((session) => session.questId === (selection.questId ?? null));
  let current = sessions.find((session) => session.id === selection.id);
  if (selection.id === undefined) current = scoped.find((session) => session.status !== "closed") ?? scoped[0];
  if (selection.id === undefined && chats.isSuccess) setSelection({ ...selection, id: current?.id ?? null });
  const send = useMutation({
    mutationFn: async ({ message, files }: { message: string; files: File[] }) => {
      if (selection.id && !current) throw new Error("Conversation unavailable. Select another Arise conversation.");
      const uploads = await encodeFiles(files);
      return current === undefined ? api.createChat("arise", message, selection.questId, uploads) : api.sendChat(current.id, message, uploads);
    },
    onSuccess: async (chat) => {
      setSelection({ id: chat.id, questId: chat.questId ?? undefined });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["chats"] }),
        client.invalidateQueries({ queryKey: ["chat", chat.id] }),
      ]);
    },
  });
  return { chats, sessions, current, selection, setSelection, send };
}

function useChatMarks() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, marks }: { id: string; marks: ChatMarks }) => api.markChat(id, marks),
    onSuccess: async (chat) => {
      client.setQueryData<{ items: ChatSession[] }>(["chats"], (data) =>
        data && { ...data, items: data.items.map((item) => (item.id === chat.id ? { ...item, ...chat } : item)) });
      await client.invalidateQueries({ queryKey: ["chats"] });
    },
  });
}

export function AriseConversation({ questId, active }: { questId: string | undefined; active: boolean }) {
  const client = useQueryClient();
  const [text, setText] = useState("");
  const [sidebar, setSidebar] = useState(() => window.innerWidth >= 640);
  const [notice, setNotice] = useState<QuestChatNotice | null>(null);
  const { chats, sessions, current, selection, setSelection, send } = useConversation(questId, active);
  const mark = useChatMarks();
  const context = current ? current.questId : selection.questId;
  const change = useMutation({
    mutationFn: ({ command, id }: { command: "interrupt" | "stop"; id: string }) =>
      command === "interrupt" ? api.interruptChat(id) : api.stopChat(id),
    onMutate: () => setNotice(null),
    onError: (error: Error) => setNotice({ text: error.message, error: true }),
    onSuccess: async (chat, { command }) => {
      setNotice({ text: command === "stop" ? "Arise chat session closed." : "Interrupt requested for the current Arise turn. The session stays open." });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["chats"] }),
        client.invalidateQueries({ queryKey: ["chat", chat.id] }),
      ]);
    },
  });
  const control = (command: "interrupt" | "stop") => {
    if (current === undefined || current.status === "closed") {
      setNotice({ text: chats.isPending ? "Wait for this Arise chat session to load." : "No open Arise chat session.", error: true });
    } else if (!change.isPending) change.mutate({ command, id: current.id });
  };
  const newChat = () => { setSelection({ id: null, questId }); setText(""); };
  return <div className="flex min-h-0 flex-1 border-t border-line">
    <ChatConversations sessions={sessions} current={current?.id ?? null} disabled={send.isPending} onSelect={(id) => setSelection({ id, questId })} onNew={newChat} collapsed={!sidebar} onToggle={() => setSidebar(!sidebar)} active={active}
      onMark={(id, marks) => mark.mutate({ id, marks })} />
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    {context && <a href={buildHash("quests", context)} className={`${hint} truncate px-3 pb-2`} title={context}>Quest · {context}</a>}
    <div className="flex min-h-0 flex-1 flex-col">
      {current === undefined
        ? <p className={`${hint} px-3`}>{context ? "Ask Arise about this quest." : "Ask Arise to help with your work."}</p>
         : active && <ChatThread key={current.id} id={current.id} followWhilePinned />}
    </div>
     {(send.error ?? mark.error ?? chats.error) && <p role="alert" className={`${reason} text-bad`}>{(send.error ?? mark.error ?? chats.error)?.message}</p>}
     <QuestChatComposer draft={{ value: text, onChange: setText }} label="Message Arise" enterSends compact
       send={(message, accepted, files) => send.mutate({ message, files }, { onSuccess: accepted })} control={control}
       canSend={chats.isSuccess && !send.isPending && !change.isPending} controlling={change.isPending} notice={notice} />
    </div>
  </div>;
}
