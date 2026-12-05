import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import { button, errorText } from "../../ui";
import { workdirApi } from "../../workdir-api";
import { ActionLabel } from "../Icon";
import { useRefreshWorkdir } from "./use-workdir";

export interface Restored {
  snapshot: string;
  paths: string[];
}

interface Props {
  questId: string;
  restored: Restored;
  onDismiss: () => void;
}

export function UndoBanner({ questId, restored, onDismiss }: Props) {
  const refresh = useRefreshWorkdir(questId);
  const undo = useMutation({
    mutationFn: async (pause: boolean) => {
      if (pause) await api.pause(questId);
      return workdirApi.undo(questId, restored.snapshot, true);
    },
    onSuccess: async (result) => {
      if (result.kind !== "done") return;
      await refresh();
      onDismiss();
    },
  });
  const needsPause = undo.data?.kind === "pause";
  const count = restored.paths.length;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 border border-accent/40 bg-accent/8 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1">
        {needsPause ? "The quest is running; pause it to undo." : `Reverted ${String(count)} ${count === 1 ? "file" : "files"}.`}
      </span>
      <button type="button" className={button} disabled={undo.isPending} onClick={() => undo.mutate(needsPause)}>
        <ActionLabel icon="reset" label={needsPause ? "Pause & undo" : "Undo"} showLabel busy={undo.isPending} />
      </button>
      <button type="button" className="icon-action text-muted" onClick={onDismiss}>
        <ActionLabel icon="close" label="Dismiss" />
      </button>
      {undo.data?.kind === "conflict" && <p className={`${errorText} w-full`}>{undo.data.message}</p>}
      {undo.isError && <p className={`${errorText} w-full`}>{problemsOf(undo.error).join("\n")}</p>}
    </div>
  );
}
