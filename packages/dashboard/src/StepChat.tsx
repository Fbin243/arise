import { memo, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Data, unwrap } from "@arise/client";
import { api, http } from "./api";
import { Pager, usePaging } from "./components/Pager";
import { PromptArea } from "./components/PromptArea";
import { Dropdown } from "./components/Dropdown";
import { button, field, panelTitle, primaryButton, reason } from "./ui";

type ChatPage = Data<ReturnType<typeof http>["api"]["quests"][":id"]["chat"]["$get"]>;
type ChatItem = ChatPage["items"][number];

function role(kind: string): string {
  if (kind === "chat.user") return "You";
  if (kind === "chat.error") return "Error";
  if (kind === "chat.applied") return "Applied";
  return "Agent";
}

function searchText(item: ChatItem): string {
  return `${role(item.kind)} ${item.text}`;
}

const ChatMessages = memo(function ChatMessages({ items }: { items: ChatItem[] }) {
  const paging = usePaging(items, "Step chat", "", searchText);
  return <div ref={paging.findRef}>
    <ol aria-label="Agent chat messages" className="list-none space-y-3 p-0">
      {paging.rows.map((item) => <li key={item.id} {...paging.findProps(item)} className="border-l-2 border-line pl-3">
        <strong className="text-xs text-muted">{role(item.kind)}</strong>
        <p className="m-0 whitespace-pre-wrap wrap-anywhere text-sm">{item.text}</p>
      </li>)}
    </ol>
    <Pager {...paging.pager} />
  </div>;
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
  return <form onSubmit={(event) => { event.preventDefault(); if (text.trim()) mutation.mutate(false); }} className="space-y-2">
    <PromptArea label="Message this step's agent" value={text} onChange={setText} rows={3} />
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={primaryButton} disabled={disabled || mutation.isPending || !text.trim()}>Send chat</button>
      {canApply && <button type="button" className={button} disabled={disabled || mutation.isPending} onClick={() => mutation.mutate(true)}>Apply discussion</button>}
      <button type="button" className={button} disabled={disabled || interrupt.isPending} onClick={() => interrupt.mutate()}>Interrupt</button>
    </div>
    {mutation.isSuccess && <p role="status" className="text-sm text-muted">Queued. The pipeline will not advance because of this message.</p>}
    {(mutation.error ?? interrupt.error) && <p role="alert" className={reason}>{(mutation.error ?? interrupt.error)?.message}</p>}
  </form>;
}

export const StepChat = memo(function StepChat({ id, terminal }: { id: string; terminal: boolean }) {
  const [step, setStep] = useState<string>();
  const [before, setBefore] = useState<number>();
  const query = useQuery({
    queryKey: ["step-chat", id, step, before],
    queryFn: () => unwrap(http().api.quests[":id"].chat.$get({
      param: { id },
      query: { step, ...(before === undefined ? {} : { before: String(before) }) },
    })),
    refetchInterval: 3000,
  });
  const data = query.data;
  const options = useMemo(() => (data?.targets ?? []).map((target) => ({
    value: target.step, label: `${target.step} · ${target.agent}`,
  })), [data?.targets]);
  return <section aria-label="Step agent chat" className="my-4 space-y-3 border border-line bg-bg-2 p-3">
    <h3 className={panelTitle}>Discuss with an agent</h3>
    <p className="text-sm text-muted">Chat does not revise or approve a step. Apply replaces outputs while approval stays waiting.</p>
    {query.error && <p role="alert" className={reason}>{query.error.message}</p>}
    {data?.step === null && <p className="text-sm text-muted">No agent session recorded yet.</p>}
    {data?.step && <>
      <Dropdown label="Target step" value={data.step} options={options} className={field}
        onChange={(value) => { setStep(value); setBefore(undefined); }} />
      <ChatMessages items={data.items} />
      <div className="flex gap-2">
        {data.before !== null && <button type="button" className={button} onClick={() => setBefore(data.before ?? undefined)}>Older messages</button>}
        {before !== undefined && <button type="button" className={button} onClick={() => setBefore(undefined)}>Latest messages</button>}
      </div>
      {terminal && <p className="text-sm text-muted">Chat is closed for terminal quests. History remains available.</p>}
      <ChatComposer key={data.step} id={id} step={data.step} canApply={data.targets.some((target) => target.step === data.step && target.canApply)} disabled={terminal} />
    </>}
  </section>;
});
