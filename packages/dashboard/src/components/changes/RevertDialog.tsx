import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, problemsOf } from "../../api";
import { errorText, hint } from "../../ui";
import { type RestoreResult, type RevertBody, workdirApi } from "../../workdir-api";
import { ConfirmDialog } from "../ConfirmDialog";
import { useRefreshWorkdir } from "./use-workdir";

export interface RevertRequest {
  title: string;
  files: { path: string; from: string | null }[];
  hunks?: string[];
  context?: number;
}

interface Props {
  questId: string;
  request: RevertRequest;
  onDone: (result: Extract<RestoreResult, { kind: "done" }>) => void;
  onClose: () => void;
}

interface Attempt {
  confirm: boolean;
  pause: boolean;
}

function Outcome({ result }: { result: RestoreResult | undefined }) {
  if (!result || result.kind === "done") return null;
  switch (result.kind) {
    case "pause":
      return <p className="text-sm text-warn">The quest is running. Pause it first, or pause and revert in one step.</p>;
    case "confirm":
      return (
        <div className="text-sm">
          <p className="text-warn">These files do not exist at the target and will be deleted:</p>
          <ul className="mt-1 max-h-40 overflow-auto font-mono text-xs">{result.deletes.map((path) => <li key={path}>{path}</li>)}</ul>
        </div>
      );
    case "stale":
    case "conflict":
      return <p className={errorText}>{result.message}</p>;
  }
}

function confirmLabel(result: RestoreResult | undefined): string {
  if (result?.kind === "pause") return "Pause & revert";
  if (result?.kind === "confirm") return "Delete and restore";
  return "Revert";
}

export function RevertDialog({ questId, request, onDone, onClose }: Props) {
  const hunkMode = request.hunks !== undefined;
  const [to, setTo] = useState<RevertBody["to"]>("base");
  const [notify, setNotify] = useState(true);
  const refresh = useRefreshWorkdir(questId);
  const mutation = useMutation({
    mutationFn: async (attempt: Attempt) => {
      if (attempt.pause) await api.pause(questId);
      return workdirApi.revert(questId, {
        files: request.files,
        to: hunkMode ? "base" : to,
        notify,
        confirm: attempt.confirm,
        ...(request.hunks ? { hunks: request.hunks } : {}),
        ...(request.context === undefined ? {} : { context: request.context }),
      });
    },
    onSuccess: async (result) => {
      if (result.kind === "done" || result.kind === "stale") await refresh();
      if (result.kind === "done") onDone(result);
    },
  });
  const result = mutation.data;
  const blocked = result?.kind === "stale" || result?.kind === "conflict";
  return (
    <ConfirmDialog
      title={request.title}
      confirmLabel={confirmLabel(result)}
      confirmIcon="reset"
      danger
      disabled={mutation.isPending || blocked}
      onCancel={onClose}
      onConfirm={() => mutation.mutate({ confirm: result?.kind === "confirm", pause: result?.kind === "pause" })}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className={hint}>{request.files.length === 1 ? request.files[0]?.path : `${String(request.files.length)} files`}</p>
        {hunkMode ? (
          <p>Undo this hunk in the working tree. A restore point is saved first.</p>
        ) : (
          <fieldset className="flex flex-col gap-1">
            <label className="flex items-center gap-2">
              <input type="radio" name="revert-to" checked={to === "base"} onChange={() => { setTo("base"); mutation.reset(); }} />
              Discard every quest change (back to the base branch)
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="revert-to" checked={to === "head"} onChange={() => { setTo("head"); mutation.reset(); }} />
              Discard unsaved edits only (back to the last save)
            </label>
          </fieldset>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={notify} onChange={(event) => setNotify(event.currentTarget.checked)} />
          Tell the agent what was reverted
        </label>
        <Outcome result={result} />
        {mutation.isError && <p className={errorText}>{problemsOf(mutation.error).join("\n")}</p>}
      </div>
    </ConfirmDialog>
  );
}
