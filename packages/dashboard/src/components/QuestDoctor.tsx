import { unwrap } from "@arise/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { http, type QuestDetail } from "../api";
import { ghostButton, primaryButton, reason } from "../ui";

export function QuestDoctor({ quest }: { quest: QuestDetail }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const route = http().api.quests[":id"].doctor;
  const param = { id: quest.id };
  const reports = useQuery({
    queryKey: ["quest-doctor", quest.id],
    queryFn: () => unwrap(route.$get({ param })),
    enabled: open,
    refetchInterval: open ? 5000 : false,
  });
  const diagnose = useMutation({
    mutationFn: () => unwrap(route.$post({ param })),
    onSuccess: () => {
      setOpen(true);
      return client.invalidateQueries({ queryKey: ["quest-doctor", quest.id] });
    },
  });
  return (
    <section aria-label="Quest doctor" className="my-3 border border-line p-3">
      {quest.doctor?.stuck.map((f) => <p key={f.key} className={reason}>Stuck: {f.detail}</p>)}
      {quest.doctor?.reminders.map((f) => <p key={f.key}>Reminder: {f.detail}</p>)}
      <button type="button" className={primaryButton} disabled={diagnose.isPending || quest.lane === "done"} onClick={() => diagnose.mutate()}>Diagnose</button>
      <button type="button" className={ghostButton} onClick={() => setOpen(!open)}>{open ? "Hide doctor report" : "Show doctor report"}</button>
      {diagnose.error && <p role="alert" className={reason}>{diagnose.error.message}</p>}
      {open && reports.error && <p role="alert" className={reason}>{reports.error.message}</p>}
      {open && reports.data?.map((report) => <DoctorResult key={report.id} parent={quest.id} result={report} />)}
    </section>
  );
}

type Result = Awaited<ReturnType<ReturnType<typeof http>["api"]["quests"][":id"]["doctor"]["$get"]>>;
type Entry = Awaited<ReturnType<Result["json"]>>[number];

function DoctorResult({ parent, result }: { parent: string; result: Entry }) {
  const [feedback, setFeedback] = useState("");
  const client = useQueryClient();
  const decide = useMutation({
    mutationFn: (solution?: string) => unwrap(http().api.quests[":id"].doctor.decide.$post({
      param: { id: parent },
      json: { child: result.id, ...(solution === undefined ? { feedback } : { solution }) },
    })),
    onSuccess: () => client.invalidateQueries({ queryKey: ["quest-doctor", parent] }),
  });
  return (
    <div className="mt-3 space-y-2">
      <a className="text-accent underline" href={`#/quests/${encodeURIComponent(result.id)}`}>Live doctor quest · {result.status}</a>
      {result.report && <>
        <h3 className="font-medium">{result.report.root_cause}</h3>
        <ul>{result.report.evidence.map((e, index) => <li key={`${index}:${e}`}>{e}</li>)}</ul>
        {result.report.solutions.map((solution) => <div key={solution.id} className="border border-line p-2">
          <p>{solution.summary}</p><p className="text-muted">Risk: {solution.risk}</p>
          <pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(solution.actions, null, 2)}</pre>
          <button type="button" className={primaryButton} disabled={decide.isPending || result.status !== "awaiting_approval"} onClick={() => decide.mutate(solution.id)}>Approve {solution.id}</button>
        </div>)}
        <label className="block">Feedback<textarea className="block w-full border border-line bg-bg p-2" value={feedback} onChange={(e) => setFeedback(e.target.value)} maxLength={8000} /></label>
        <button type="button" className={ghostButton} disabled={decide.isPending || result.status !== "awaiting_approval"} onClick={() => decide.mutate(undefined)}>{feedback.trim() ? "Feedback / re-diagnose" : "Reject / re-diagnose"}</button>
      </>}
      {decide.error && <p role="alert" className={reason}>{decide.error.message}</p>}
    </div>
  );
}
