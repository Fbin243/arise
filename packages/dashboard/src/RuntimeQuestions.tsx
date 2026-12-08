import { memo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type RuntimeForm } from "./api";
import { Markdown } from "./components/Markdown";
import { ghostButton } from "./ui";

function Question({ questId, form }: { questId: string; form: RuntimeForm }) {
  const [answer, setAnswer] = useState<Record<string, string>>({});
  const client = useQueryClient();
  const key = ["runtime-forms", questId, form.sessionID];
  const mutation = useMutation({
    mutationFn: () => api.replyForm(questId, form.sessionID, form.id, answer),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: key });
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const unsupported = form.fields.some((field) => field.type !== "string");
  const complete = form.fields.every((field) => answer[field.key]?.trim());
  return (
    <form
      className="my-2 space-y-2 rounded border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!unsupported && complete) mutation.mutate();
      }}
    >
      <div className="font-medium text-accent"><Markdown text={form.title} /></div>
      {form.fields.map((field) => (
        <div key={field.key} className="block space-y-1">
          <Markdown text={field.title} />
          {field.description && <div className="text-muted"><Markdown text={field.description} /></div>}
          {field.type === "string" && (
            <input
              aria-label={field.title}
              className="block w-full rounded border border-line bg-transparent p-2"
              list={field.options?.length ? `${form.id}-${field.key}` : undefined}
              value={answer[field.key] ?? ""}
              disabled={mutation.isPending}
              onChange={(event) => setAnswer({ ...answer, [field.key]: event.target.value })}
              required
            />
          )}
          <datalist id={`${form.id}-${field.key}`}>
            {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </datalist>
        </div>
      ))}
      {unsupported && <p role="alert">This question requires a field type not yet supported here.</p>}
      {mutation.error && <p role="alert" className="text-bad">{mutation.error.message}</p>}
      <button type="submit" className={ghostButton} disabled={!complete || unsupported || mutation.isPending}>
        {mutation.isPending ? "Sending…" : "Send answer"}
      </button>
    </form>
  );
}

export const RuntimeQuestions = memo(function RuntimeQuestions({ questId, sessionId, active = true }: { questId: string; sessionId: string; active?: boolean }) {
  const query = useQuery({
    queryKey: ["runtime-forms", questId, sessionId],
    queryFn: () => api.forms(questId, sessionId),
    refetchInterval: (query) => active || (query.state.data?.forms.length ?? 0) > 0 ? 3000 : false,
    staleTime: 3000,
    refetchOnWindowFocus: true,
  });
  return (
    <section aria-label="Agent questions">
      {query.error && <p role="alert" className="text-bad">Questions unavailable: {query.error.message}</p>}
      {query.data?.forms.map((form) => <Question key={form.id} questId={questId} form={form} />)}
    </section>
  );
});
