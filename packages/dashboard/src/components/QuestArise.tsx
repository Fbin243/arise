import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ChatSession, type QuestDetail } from "../api";
import { encodeFiles } from "../chat-files";
import { ChatThread } from "./ChatThread";
import { QuestChatComposer, type QuestChatNotice } from "./QuestChatComposer";
import { hint, reason } from "../ui";

const AGENT = "arise";

function Findings({ quest }: { quest: QuestDetail }) {
  const findings = [...(quest.doctor?.stuck ?? []), ...(quest.doctor?.reminders ?? [])];
  if (findings.length === 0) return null;
  return <ul aria-label="Health findings" className="flex flex-col gap-1 px-3 pb-2">
    {findings.map((f) => <li key={f.key} className={`${reason} text-bad`}>{f.detail}</li>)}
  </ul>;
}

function useQuestConversation(quest: string, active: boolean) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState<QuestChatNotice | null>(null);
  const queryKey = ["chats", quest];
  const chats = useQuery({
    queryKey,
    queryFn: () => api.chats(quest),
    enabled: active,
    refetchInterval: active ? 5000 : false,
  });
  const items = chats.data?.items;
  const current = selected === undefined
    ? items?.find((chat) => chat.status !== "closed") ?? items?.[0]
    : items?.find((chat) => chat.id === selected);
  if (selected === undefined && current !== undefined) setSelected(current.id);
  const refresh = (chat: ChatSession) => {
    client.setQueryData<{ items: ChatSession[] }>(queryKey, (previous) => ({
      items: [chat, ...(previous?.items ?? []).filter((item) => item.id !== chat.id)],
    }));
    return Promise.all([
      client.invalidateQueries({ queryKey: ["chats"] }),
      client.invalidateQueries({ queryKey: ["chat", chat.id] }),
    ]);
  };
  const onError = (error: Error) => setNotice({ text: error.message, error: true });
  const send = useMutation({
    mutationFn: async ({ message, files }: { message: string; files: File[] }) => {
      const uploads = await encodeFiles(files);
      return current === undefined ? api.createChat(AGENT, message, quest, uploads) : api.sendChat(current.id, message, uploads);
    },
    onMutate: () => setNotice(null),
    onError,
    onSuccess: (chat) => {
      setSelected(chat.id);
      return refresh(chat);
    },
  });
  const change = useMutation({
    mutationFn: ({ command, id }: { command: "interrupt" | "stop"; id: string }) =>
      command === "interrupt" ? api.interruptChat(id) : api.stopChat(id),
    onMutate: () => setNotice(null),
    onError,
    onSuccess: (chat, { command }) => {
      setNotice({ text: command === "stop" ? "Arise chat session closed." : "Interrupt requested for the current Arise turn. The session stays open." });
      return refresh(chat);
    },
  });
  const control = (command: "interrupt" | "stop") => {
    if (current === undefined || current.status === "closed") {
      setNotice({ text: chats.isPending || (current === undefined && send.isPending)
        ? "Wait for this Arise chat session to load." : "No open Arise chat session.", error: true });
    } else if (!change.isPending) {
      change.mutate({ command, id: current.id });
    }
  };
  return { chats, current, send, control, controlling: change.isPending, notice };
}

export function QuestArise({ quest, active }: { quest: QuestDetail; active: boolean }) {
  const { chats, current, send, control, controlling, notice } = useQuestConversation(quest.id, active);
  return <div className="flex min-h-0 flex-1 flex-col">
    <Findings quest={quest} />
    {chats.error && <p role="alert" className={`${reason} px-3 text-bad`}>{chats.error.message}</p>}
    <div className="flex min-h-0 flex-1 flex-col px-3">
      {current === undefined
        ? <p className={`${hint} overflow-y-auto`}>Ask arise about this quest. It reads the quest with the CLI and its tools, and can fix it.</p>
        : active && <ChatThread key={current.id} id={current.id} followWhilePinned />}
    </div>
    <QuestChatComposer send={(message, accepted, files) => send.mutate({ message, files }, { onSuccess: accepted })} control={control}
      canSend={chats.data !== undefined && !send.isPending && !controlling} controlling={controlling} notice={notice} />
  </div>;
}
