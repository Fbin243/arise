import { memo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type RuntimeForm } from "./api";
import { Markdown } from "./components/Markdown";
import { ghostButton } from "./ui";

function AnswerField({ field, value, disabled, onChange }: {
  field: RuntimeForm["fields"][number];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const options = field.options ?? [];
  return (
    <fieldset className="min-w-0 space-y-3" disabled={disabled}>
      <legend className="mb-2 font-medium"><Markdown text={field.title} /></legend>
      {field.description && <div className="text-muted"><Markdown text={field.description} /></div>}
      {field.type === "string" && <>
        {options.length > 0 && <div className="space-y-2">
          {options.map((option) => <label key={option.value} className="flex cursor-pointer items-start gap-2 py-1">
            <input type="radio" name={field.key} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="mt-1 accent-accent" />
            <span className="min-w-0">
              <Markdown text={option.label} />
              {option.description && <span className="block text-muted"><Markdown text={option.description} /></span>}
            </span>
          </label>)}
        </div>}
        {(options.length === 0 || field.custom !== false) && <input
          aria-label={field.title}
          placeholder={options.length > 0 ? "Or write your own answer…" : "Your answer…"}
          className="block w-full border-0 border-b border-line bg-transparent px-0 py-2 outline-none focus:border-accent"
          value={options.some((option) => option.value === value) ? "" : value}
          onChange={(event) => onChange(event.target.value)}
        />}
      </>}
    </fieldset>
  );
}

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
      className="my-4 space-y-4 px-3 [&_[data-streamdown=code-block]]:border-0 [&_[data-streamdown=table-wrapper]]:border-0"
      onSubmit={(event) => {
        event.preventDefault();
        if (!unsupported && complete) mutation.mutate();
      }}
    >
      <div className="font-medium text-accent"><Markdown text={form.title} /></div>
      {form.fields.map((field) => <AnswerField key={field.key} field={field} value={answer[field.key] ?? ""} disabled={mutation.isPending} onChange={(value) => setAnswer({ ...answer, [field.key]: value })} />)}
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
