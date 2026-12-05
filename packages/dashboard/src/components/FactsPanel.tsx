import { IconButton } from "./IconButton";
import { memo, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { factsPatch, parseFacts } from "../facts";
import { useToast } from "./Toast";
import { Collapsible } from "./Collapsible";
import { CodeEditor } from "./CodeEditor";
import { hint, reason } from "../ui";
import { useFindReveal } from "../page-find-state";
import { draftResult } from "../editor-validation";
import { EditorLayout } from "./EditorLayout";

export const FactsPanel = memo(function FactsPanel({ questId, facts }: { questId: string; facts: Record<string, unknown> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<{ baseline: Record<string, unknown>; text: string } | null>(null);
  const serialized = useMemo(() => JSON.stringify(facts, null, 2), [facts]);
  const open = draft !== null;
  const beginEdit = () => setDraft({ baseline: facts, text: serialized });
  useFindReveal(serialized, beginEdit, !open);
  const text = draft?.text ?? "";
  const parsed = useMemo(() => parseFacts(text), [text]);
  const save = useMutation({
    mutationFn: (value: Record<string, unknown>) => api.editFacts(questId, value),
    onSuccess: (r) => {
      toast.push("ok", r.changed.length === 0 ? "No changes" : `Changed ${r.changed.join(", ")}`);
      setDraft(null);
      void qc.invalidateQueries();
    },
    onError: (err: Error) => toast.push("error", problemsOf(err).join("; ")),
  });
  return (
    <Collapsible
      title="Facts"
      actions={
        <IconButton icon={open ? "close" : "edit"} label={open ? "Close" : "Edit"} className="size-7 min-h-7 min-w-7 p-0" aria-expanded={open} onClick={() => {
            if (open) setDraft(null);
            else beginEdit();
          }} />
      }
    >
      {!open && <p className={hint}>{Object.keys(facts).length} facts. Edit them as JSON to unstick a quest.</p>}
      {draft && (
        <EditorLayout
          heading="Edit facts"
          label="Facts editor"
          className="flex min-w-0 flex-col gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (parsed.ok) save.mutate(factsPatch(draft.baseline, parsed.facts));
          }}
          save={{ pending: save.isPending, disabled: !parsed.ok, failed: save.isError }}
          validation={{
            inputs: [questId, text],
            check: () => draftResult(parsed.ok ? [] : [parsed.error], "JSON object checked."),
          }}
        >
          <CodeEditor language="json" className="text-xs" minHeight="12rem" value={text} onChange={(value) => setDraft({ ...draft, text: value })} ariaLabel="Quest facts as JSON" />
          {!parsed.ok && <span className={reason}>{parsed.error}</span>}
          <p className={hint}>Keys you remove are deleted. The edit is recorded on the timeline.</p>
        </EditorLayout>
      )}
    </Collapsible>
  );
});
