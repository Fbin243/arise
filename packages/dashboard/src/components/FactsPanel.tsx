import { memo, useMemo, useState } from "react";
import { ActionLabel } from "./Icon";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { parseFacts } from "../facts";
import { useToast } from "./Toast";
import { Collapsible } from "./Collapsible";
import { field, ghostButton, hint, reason } from "../ui";
import { useFindReveal } from "../page-find-state";
import { draftResult } from "../editor-validation";
import { EditorLayout } from "./EditorLayout";

export const FactsPanel = memo(function FactsPanel({ questId, facts }: { questId: string; facts: Record<string, unknown> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const serialized = useMemo(() => JSON.stringify(facts, null, 2), [facts]);
  useFindReveal(serialized, () => {
    setText(serialized);
    setOpen(true);
  }, !open);
  const parsed = useMemo(() => parseFacts(text), [text]);
  const save = useMutation({
    mutationFn: (value: Record<string, unknown>) => api.editFacts(questId, value),
    onSuccess: (r) => {
      toast.push("ok", r.changed.length === 0 ? "No changes" : `Changed ${r.changed.join(", ")}`);
      setOpen(false);
      void qc.invalidateQueries();
    },
    onError: (err: Error) => toast.push("error", problemsOf(err).join("; ")),
  });
  return (
    <Collapsible
      title="Facts"
      actions={
        <button
          type="button"
          className={`${ghostButton} min-h-7 px-2 py-0.5`}
          aria-expanded={open}
          onClick={() => {
            setText(serialized);
            setOpen(!open);
          }}
        >
          <ActionLabel icon={open ? "close" : "edit"} label={open ? "Close" : "Edit"} />
        </button>
      }
    >
      {!open && <p className={hint}>{Object.keys(facts).length} facts. Edit them as JSON to unstick a quest.</p>}
      {open && (
        <EditorLayout
          heading="Edit facts"
          label="Facts editor"
          className="flex min-w-0 flex-col gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (parsed.ok) save.mutate(parsed.facts);
          }}
          save={{ pending: save.isPending, disabled: !parsed.ok, failed: save.isError }}
          validation={{
            inputs: [questId, text],
            check: () => draftResult(parsed.ok ? [] : [parsed.error], "JSON object checked."),
          }}
        >
          <textarea
            className={`${field} min-h-48 w-full resize-y font-mono text-xs`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Quest facts as JSON"
            spellCheck={false}
          />
          {!parsed.ok && <span className={reason}>{parsed.error}</span>}
          <p className={hint}>Keys you remove are deleted. The edit is recorded on the timeline.</p>
        </EditorLayout>
      )}
    </Collapsible>
  );
});
