import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import type { PackView } from "../../api";
import { useJsonDraft } from "../../json-draft";
import { parseJson } from "../../json";
import { useScope } from "../../scope";
import { button, field, hint } from "../../ui";
import { ActionLabel } from "../Icon";
import { ProblemList } from "../EmptyState";
import { useToast } from "../Toast";
import { useRefreshExtensions } from "./refresh";

export function PackConfigEditor({ pack }: { pack: PackView }) {
  const { scope } = useScope();
  const refresh = useRefreshExtensions();
  const toast = useToast();
  const { text, setText, changed } = useJsonDraft(pack.config);
  const save = useMutation({
    mutationFn: () => {
      const parsed = parseJson(text);
      if (!parsed.ok || typeof parsed.value !== "object" || parsed.value === null || Array.isArray(parsed.value)) {
        throw new Error("config must be a JSON object");
      }
      return api.savePackSettings(pack.id, scope, { config: Object.fromEntries(Object.entries(parsed.value)) });
    },
    onSuccess: () => {
      toast.push("ok", `Saved ${pack.id} config`);
      refresh();
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <textarea
        className={`${field} min-h-28 w-full font-mono`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={`${pack.id} config`}
      />
      {pack.configSchema === null && <p className={hint}>This pack declares no config.</p>}
      <div>
        <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate()}>
          <ActionLabel icon="save" label="Save config" />
        </button>
      </div>
      {save.error && <ProblemList problems={problemsOf(save.error)} />}
      {changed && <p className={hint}>Configuration changed on the server. Your draft is preserved.</p>}
    </div>
  );
}
