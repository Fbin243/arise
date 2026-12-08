import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Data, unwrap } from "@arise/client";
import { api, http } from "./api";
import { PromptArea } from "./components/PromptArea";
import { Dropdown } from "./components/Dropdown";
import { ChatBubble, type BubbleSide, thread } from "./components/ChatBubble";
import { AgentAvatar } from "./components/AgentAvatar";
import type { StoredAvatar } from "./agent-avatar";
import { useAgentAvatar } from "./use-agent-avatar";
import { Markdown } from "./components/Markdown";
import { button, ghostButton, hint, primaryButton, reason } from "./ui";

type ChatPage = Data<ReturnType<typeof http>["api"]["quests"][":id"]["chat"]["$get"]>;
type ChatItem = ChatPage["items"][number];

const VISIBLE = 100;

function sideOf(kind: string): BubbleSide {
  if (kind === "chat.user") return "user";
  if (kind === "chat.error") return "error";
  if (kind === "chat.applied") return "system";
  return "agent";
}

function authorOf(kind: string, agent: string): string {
  if (kind === "chat.user") return "You";
  if (kind === "chat.error") return "Error";
  if (kind === "chat.applied") return "Applied";
  return agent;
}

const ChatMessages = memo(function ChatMessages({ items, agent, avatar }: { items: ChatItem[]; agent: string; avatar: StoredAvatar | null }) {
  const rows = useMemo(() => items.slice(-VISIBLE), [items]);
  return <ol aria-label="Agent chat messages" className={thread}>
    {rows.map((item) => <ChatBubble key={item.id} side={sideOf(item.kind)} author={authorOf(item.kind, agent)} agent={agent} avatar={avatar}>
      {item.kind === "chat.reply" ? <Markdown text={item.text} /> : <p className="m-0 whitespace-pre-wrap">{item.text}</p>}
    </ChatBubble>)}
  </ol>;
});

function ChatComposer({ id, step, canApply, disabled }: { id: string; step: string; canApply: boolean; disabled: boolean }) {
  const [text, setText] = useState("");
  const client = useQueryClient();
  const route = http().api.quests[":id"].chat;
  const mutation = useMutation({
    mutationFn: (apply: boolean) => apply
      ? unwrap(route.apply.$post({ param: { id }, json: { step } }))
      : unwrap(route.$post({ param: { id }, json: { step, text } })),
    onSuccess: async () => {
      setText("");
      await client.invalidateQueries({ queryKey: ["step-chat", id] });
    },
  });
  const interrupt = useMutation({ mutationFn: () => api.interrupt(id) });
  const error = mutation.error ?? interrupt.error;
  return <form onSubmit={(event) => { event.preventDefault(); if (text.trim()) mutation.mutate(false); }} className="space-y-2 p-3 pt-1">
    {mutation.isSuccess && <p role="status" className={hint}>Queued. The pipeline will not advance because of this message.</p>}
    {error && <p role="alert" className={reason}>{error.message}</p>}
    <PromptArea label="Message this step's agent" value={text} onChange={setText} rows={2} className="min-h-12" />
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" className={primaryButton} disabled={disabled || mutation.isPending || !text.trim()}>Send chat</button>
      {canApply && <button type="button" className={button} disabled={disabled || mutation.isPending} onClick={() => mutation.mutate(true)}>Apply discussion</button>}
      <button type="button" className={ghostButton} disabled={disabled || interrupt.isPending} onClick={() => interrupt.mutate()}>Interrupt</button>
    </div>
  </form>;
}

function useStickToEnd(count: number, active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (active && element) element.scrollTop = element.scrollHeight;
  }, [count, active]);
  return ref;
}

export const StepChat = memo(function StepChat({ id, terminal, active = true }: { id: string; terminal: boolean; active?: boolean }) {
  const [step, setStep] = useState<string>();
  const [before, setBefore] = useState<number>();
  const query = useQuery({
    queryKey: ["step-chat", id, step, before],
    queryFn: () => unwrap(http().api.quests[":id"].chat.$get({
      param: { id },
      query: { step, ...(before === undefined ? {} : { before: String(before) }) },
    })),
    enabled: active,
    refetchInterval: active ? 3000 : false,
  });
  const data = query.data;
  const options = useMemo(() => (data?.targets ?? []).map((target) => ({
    value: target.step, label: `${target.step} · ${target.agent}`,
  })), [data?.targets]);
  const target = data?.targets.find((item) => item.step === data.step);
  const avatar = useAgentAvatar(target?.agent);
  const scroller = useStickToEnd(before === undefined ? (data?.items.length ?? 0) : 0, active);
  return <section aria-label="Step agent chat" className="flex min-h-0 flex-1 flex-col">
    {data?.step && <div className="flex items-center gap-2.5 px-3 py-2.5">
      <AgentAvatar id={target?.agent ?? "agent"} avatar={avatar} size={28} />
      <Dropdown label="Target step" value={data.step} options={options} className="w-full"
        onChange={(value) => { setStep(value); setBefore(undefined); }} />
    </div>}
    <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-3">
      <p className={`${hint} text-center`}>Chat does not revise or approve a step. Apply replaces outputs while approval stays waiting.</p>
      {query.error && <p role="alert" className={reason}>{query.error.message}</p>}
      {data?.step === null && <p className={`${hint} text-center`}>No agent session recorded yet.</p>}
      {data && data.before !== null && <div className="flex justify-center"><button type="button" className={ghostButton} onClick={() => setBefore(data.before ?? undefined)}>Older messages</button></div>}
      {data?.step && <ChatMessages items={data.items} agent={target?.agent ?? "Agent"} avatar={avatar} />}
      {before !== undefined && <div className="flex justify-center"><button type="button" className={ghostButton} onClick={() => setBefore(undefined)}>Latest messages</button></div>}
      {terminal && <p className={`${hint} text-center`}>Chat is closed for terminal quests. History remains available.</p>}
    </div>
    {data?.step && <ChatComposer key={data.step} id={id} step={data.step} canApply={target?.canApply ?? false} disabled={terminal} />}
  </section>;
});
