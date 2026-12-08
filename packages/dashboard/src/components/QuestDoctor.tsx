import { unwrap } from "@arise/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { http, type QuestDetail } from "../api";
import { ChatBubble, thread } from "./ChatBubble";
import { PromptArea } from "./PromptArea";
import { ghostButton, hint, primaryButton, reason } from "../ui";

type Result = Awaited<ReturnType<ReturnType<typeof http>["api"]["quests"][":id"]["doctor"]["$get"]>>;
type Entry = Awaited<ReturnType<Result["json"]>>[number];

type Decision = { child: string } & ({ solution: string } | { feedback: string });

function useDecide(parent: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (json: Decision) => unwrap(http().api.quests[":id"].doctor.decide.$post({ param: { id: parent }, json })),
    onSuccess: () => client.invalidateQueries({ queryKey: ["quest-doctor", parent] }),
  });
}

function DoctorResult({ parent, result }: { parent: string; result: Entry }) {
  const decide = useDecide(parent);
  const awaiting = result.status === "awaiting_approval";
  return <ChatBubble side="agent" author="Doctor">
    <div className="space-y-2">
      <a className="text-accent underline" href={`#/quests/${encodeURIComponent(result.id)}`}>Live doctor quest · {result.status}</a>
      {result.report === null && <p className={hint}>Diagnosing…</p>}
      {result.report && <>
        <p className="m-0 font-medium">{result.report.root_cause}</p>
        <ul className="m-0 pl-4 text-xs text-muted">{result.report.evidence.map((e, index) => <li key={`${index}:${e}`}>{e}</li>)}</ul>
        {result.report.solutions.map((solution) => <div key={solution.id} className="space-y-1 rounded-md border border-line bg-bg p-2">
          <p className="m-0">{solution.summary}</p>
          <p className={`m-0 ${hint}`}>Risk: {solution.risk}</p>
          <pre className="m-0 max-h-40 overflow-auto font-mono text-2xs whitespace-pre-wrap">{JSON.stringify(solution.actions, null, 2)}</pre>
          <button type="button" className={primaryButton} disabled={decide.isPending || !awaiting} onClick={() => decide.mutate({ child: result.id, solution: solution.id })}>Approve {solution.id}</button>
        </div>)}
      </>}
      {decide.error && <p role="alert" className={reason}>{decide.error.message}</p>}
    </div>
  </ChatBubble>;
}

function DoctorComposer({ quest, latest }: { quest: QuestDetail; latest: Entry | undefined }) {
  const [feedback, setFeedback] = useState("");
  const client = useQueryClient();
  const diagnose = useMutation({
    mutationFn: () => unwrap(http().api.quests[":id"].doctor.$post({ param: { id: quest.id } })),
    onSuccess: () => client.invalidateQueries({ queryKey: ["quest-doctor", quest.id] }),
  });
  const decide = useDecide(quest.id);
  const pending = latest?.status === "awaiting_approval" && latest.report !== null ? latest.id : undefined;
  const awaiting = pending !== undefined;
  const error = diagnose.error ?? decide.error;
  return <form className="space-y-2 border-t border-line p-3" onSubmit={(event) => {
    event.preventDefault();
    if (pending !== undefined) decide.mutate({ child: pending, feedback }, { onSuccess: () => setFeedback("") });
  }}>
    {error && <p role="alert" className={reason}>{error.message}</p>}
    {awaiting && <PromptArea label="Feedback for the doctor" value={feedback} onChange={setFeedback} rows={2} className="min-h-12" />}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={awaiting ? ghostButton : primaryButton} disabled={diagnose.isPending || quest.lane === "done"} onClick={() => diagnose.mutate()}>Diagnose</button>
      {awaiting && <button type="submit" className={primaryButton} disabled={decide.isPending}>{feedback.trim() ? "Feedback / re-diagnose" : "Reject / re-diagnose"}</button>}
    </div>
  </form>;
}

export function QuestDoctor({ quest, active = true }: { quest: QuestDetail; active?: boolean }) {
  const reports = useQuery({
    queryKey: ["quest-doctor", quest.id],
    queryFn: () => unwrap(http().api.quests[":id"].doctor.$get({ param: { id: quest.id } })),
    enabled: active,
    refetchInterval: active ? 5000 : false,
  });
  const ordered = useMemo(() => [...(reports.data ?? [])].reverse(), [reports.data]);
  return <section aria-label="Quest doctor" className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-3">
      <p className={`${hint} text-center`}>The doctor reads this quest, explains why it is stuck and proposes fixes. Nothing changes until you approve one.</p>
      <ol aria-label="Doctor messages" className={thread}>
        {quest.doctor?.stuck.map((f) => <ChatBubble key={f.key} side="error" author="Stuck">{f.detail}</ChatBubble>)}
        {quest.doctor?.reminders.map((f) => <ChatBubble key={f.key} side="system" author="Reminder">{f.detail}</ChatBubble>)}
        {ordered.map((report) => <DoctorResult key={report.id} parent={quest.id} result={report} />)}
      </ol>
      {reports.error && <p role="alert" className={reason}>{reports.error.message}</p>}
    </div>
    <DoctorComposer quest={quest} latest={reports.data?.[0]} />
  </section>;
}
