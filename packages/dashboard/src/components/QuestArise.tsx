import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type QuestDetail } from "../api";
import { ChatThread } from "./ChatThread";
import { PromptArea } from "./PromptArea";
import { hint, primaryButton, reason } from "../ui";

const AGENT = "arise";

function Findings({ quest }: { quest: QuestDetail }) {
  const findings = [...(quest.doctor?.stuck ?? []), ...(quest.doctor?.reminders ?? [])];
  if (findings.length === 0) return null;
  return <ul aria-label="Health findings" className="flex flex-col gap-1 px-3 pb-2">
    {findings.map((f) => <li key={f.key} className={`${reason} text-bad`}>{f.detail}</li>)}
  </ul>;
}

export function QuestArise({ quest, active }: { quest: QuestDetail; active: boolean }) {
  const client = useQueryClient();
  const [text, setText] = useState("");
  const chats = useQuery({
    queryKey: ["chats", quest.id],
    queryFn: () => api.chats(quest.id),
    enabled: active,
    refetchInterval: active ? 5000 : false,
  });
  const current = chats.data?.items.find((c) => c.status !== "closed") ?? chats.data?.items[0];
  const send = useMutation({
    mutationFn: (message: string) =>
      current === undefined ? api.createChat(AGENT, message, quest.id) : api.sendChat(current.id, message),
    onSuccess: async () => {
      setText("");
      await client.invalidateQueries({ queryKey: ["chats", quest.id] });
      if (current !== undefined) await client.invalidateQueries({ queryKey: ["chat", current.id] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (message !== "" && !send.isPending) send.mutate(message);
  };
  return <div className="flex min-h-0 flex-1 flex-col">
    <Findings quest={quest} />
    <div className="min-h-0 flex-1 overflow-y-auto px-3">
      {current === undefined
        ? <p className={hint}>Ask arise about this quest. It reads the quest with the CLI and its tools, and can fix it.</p>
        : active && <ChatThread id={current.id} />}
    </div>
    <form className="flex flex-col gap-2 border-t border-line p-3" onSubmit={submit}>
      <PromptArea value={text} onChange={setText} label="Message arise" placeholder="Why is this quest stuck?" rows={2} />
      {send.error !== null && <p role="alert" className={`${reason} text-bad`}>{send.error.message}</p>}
      <div className="flex justify-end">
        <button type="submit" className={primaryButton} disabled={text.trim() === "" || send.isPending}>Send</button>
      </div>
    </form>
  </div>;
}
