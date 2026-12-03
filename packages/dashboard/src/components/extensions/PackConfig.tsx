import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import type { PackView } from "../../api";
import { useJsonDraft } from "../../json-draft";
import { isRecord, parseJson } from "../../json";
import { useScope } from "../../scope";
import { field, hint } from "../../ui";
import { draftResult } from "../../editor-validation";
import { EditorLayout } from "../EditorLayout";
import { ProblemList } from "../EmptyState";
import { useToast } from "../Toast";
import { useRefreshExtensions } from "./refresh";
import { useProtectDraft } from "../../refresh-guard";

function parsePackConfig(text: string) {
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value)) throw new Error("config must be a JSON object");
  return Object.fromEntries(Object.entries(parsed.value));
}

export function PackConfigEditor({ pack }: { pack: PackView }) {
  const { scope } = useScope();
  const refresh = useRefreshExtensions();
  const toast = useToast();
  const { text, setText, changed, dirty, discard, acknowledge } = useJsonDraft(pack.config);
  const save = useMutation({
    mutationFn: (raw: string) => api.savePackSettings(pack.id, scope, { config: parsePackConfig(raw) }),
    onSuccess: (_res, submitted) => {
      acknowledge(submitted);
      toast.push("ok", `Saved ${pack.id} config`);
      refresh();
    },
  });
  useProtectDraft(dirty, save.isPending, discard);
  return (
    <EditorLayout
      heading="Pack config"
      label={`${pack.id} pack config editor`}
      className="flex min-w-0 flex-col gap-2"
      save={{ onClick: () => save.mutate(text), pending: save.isPending, saved: save.isSuccess && text === save.variables, failed: save.isError }}
      validation={{
        inputs: [pack.id, text, scope.scope, scope.repo],
        check: () => {
          parsePackConfig(text);
          return draftResult([], "JSON object checked; server rules were not checked.");
        },
      }}
    >
      <textarea
        disabled={save.isPending}
        className={`${field} min-h-28 w-full font-mono`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={`${pack.id} config`}
      />
      {pack.configSchema === null && <p className={hint}>This pack declares no config.</p>}
      {save.error && <ProblemList problems={problemsOf(save.error)} />}
      {changed && <p className={hint}>Configuration changed on the server. Your draft is preserved.</p>}
    </EditorLayout>
  );
}
