import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import type { InspectionView } from "../../api";
import { useScope } from "../../scope";
import { button, field } from "../../ui";
import { ProblemList } from "../EmptyState";
import { ActionLabel } from "../Icon";
import { useProtectDraft } from "../../refresh-guard";

export function PackInstall({ onInspect }: { onInspect: (view: InspectionView) => void }) {
  const { scope } = useScope();
  const [source, setSource] = useState("");
  const inspect = useMutation({ mutationFn: () => api.inspectPack(source.trim(), scope), onSuccess: (view) => {
    setSource("");
    onInspect(view);
  } });
  useProtectDraft(source !== "", inspect.isPending, () => setSource(""));
  return (
    <form
      data-refresh-editor=""
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (source.trim() !== "") inspect.mutate();
      }}
    >
      <div className="flex gap-2">
        <input
          className={`${field} min-w-0 flex-1 font-mono`}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="github:owner/repo/pack@v1.0.0"
          aria-label="Pack source"
        />
        <button type="submit" className={button} disabled={inspect.isPending || source.trim() === ""}>
          <ActionLabel icon="search" label="Inspect" showLabel />
        </button>
      </div>
      {inspect.error && <ProblemList problems={problemsOf(inspect.error)} />}
    </form>
  );
}
