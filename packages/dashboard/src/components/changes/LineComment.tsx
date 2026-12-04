import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, problemsOf } from "../../api";
import { errorText, field, hint } from "../../ui";
import type { DiffLine } from "../../workdir-api";
import { ConfirmDialog } from "../ConfirmDialog";

export interface LineSelection {
  line: DiffLine;
  side: "old" | "new";
}

export function lineComment(path: string, selection: LineSelection, text: string, range?: string): string {
  const number = selection.side === "old" ? selection.line.old : selection.line.new;
  return `Review comment on ${JSON.stringify(path)}, ${selection.side} line ${String(number)}${range ? `, step range ${range}` : ""}:\n${selection.line.text}\n\n${text.trim()}`;
}

export function LineComment({ id, path, selection, range, onClose }: { id: string; path: string; selection: LineSelection; range?: string | undefined; onClose: () => void }) {
  const [text, setText] = useState("");
  const mutation = useMutation({
    mutationFn: () => api.steer(id, lineComment(path, selection, text, range)),
    onSuccess: onClose,
  });
  const number = selection.side === "old" ? selection.line.old : selection.line.new;
  return (
    <ConfirmDialog title={`Comment · ${path}:${String(number)}`} confirmLabel="Send to agent" disabled={text.trim() === "" || mutation.isPending} onConfirm={() => mutation.mutate()} onCancel={onClose}>
      <p className={hint}>{selection.side} side · This sends context and your comment to the quest's agent.</p>
      <pre className="max-h-24 overflow-auto whitespace-pre-wrap text-xs">{selection.line.text}</pre>
      <textarea aria-label="Line comment" className={`${field} min-h-28 w-full`} value={text} onChange={(event) => setText(event.currentTarget.value)} />
      {mutation.isError && <p className={errorText}>{problemsOf(mutation.error).join("\n")}</p>}
    </ConfirmDialog>
  );
}
