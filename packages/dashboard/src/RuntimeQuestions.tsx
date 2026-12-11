import { memo, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type RuntimeForm } from "./api";
import { Markdown } from "./components/Markdown";
import { ghostButton } from "./ui";
import { LoadingIndicator } from "./components/EmptyState";

type Answer = string | string[];

function AnswerField({ field, value, disabled, onChange }: {
  field: RuntimeForm["fields"][number];
  value: Answer;
  disabled: boolean;
  onChange: (value: Answer) => void;
}) {
  const options = field.options ?? [];
  const name = useId();
  const selected = Array.isArray(value) ? value : [];
  const multiple = field.type === "multiselect";
  const text = typeof value === "string" ? value : "";
  return (
    <fieldset className="min-w-0 space-y-3" disabled={disabled}>
      <legend className="mb-2 font-medium"><Markdown text={field.title} /></legend>
      {field.description && <div className="text-muted"><Markdown text={field.description} /></div>}
      {(field.type === "string" || multiple) && <>
        {options.length > 0 && <div className="space-y-2">
          {options.map((option) => <label key={option.value} className="flex cursor-pointer items-start gap-2 py-1">
            <input type={multiple ? "checkbox" : "radio"} name={name} value={option.value} checked={multiple ? selected.includes(option.value) : text === option.value} onChange={(event) => {
              if (!multiple) onChange(option.value);
              else if (event.target.checked) onChange([...selected, option.value]);
              else onChange(selected.filter((item) => item !== option.value));
            }} className="mt-1 shrink-0 accent-accent" />
            <span className="min-w-0">
              <Markdown text={option.label} />
              {option.description && <span className="block text-muted"><Markdown text={option.description} /></span>}
            </span>
          </label>)}
        </div>}
        {!multiple && (options.length === 0 || field.custom !== false) && <input
          aria-label={field.title}
          placeholder={options.length > 0 ? "Or write your own answer…" : "Your answer…"}
          className="block w-full border-0 border-b border-line bg-transparent px-0 py-2 outline-none focus:border-accent"
          value={options.some((option) => option.value === text) ? "" : text}
          onChange={(event) => onChange(event.target.value)}
        />}
      </>}
    </fieldset>
  );
}

function isComplete(field: RuntimeForm["fields"][number], value: Answer | undefined) {
  if (field.type === "multiselect") {
    const count = Array.isArray(value) ? value.length : 0;
    return count >= (field.minItems ?? 1) && count <= (field.maxItems ?? Infinity);
  }
  return typeof value === "string" && value.trim().length > 0;
}

function Question({ questId, form }: { questId: string; form: RuntimeForm }) {
  const [answer, setAnswer] = useState<Record<string, Answer>>({});
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => api.replyForm(questId, form.sessionID, form.id, Object.fromEntries(
      form.fields.map((field) => [field.key, answer[field.key] ?? []]),
    )),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["quest", questId] }),
        client.invalidateQueries({ queryKey: ["quests"] }),
      ]);
    },
  });
  const unsupported = form.fields.length === 0 || form.fields.some((field) => field.type !== "string" && field.type !== "multiselect");
  const complete = form.fields.every((field) => isComplete(field, answer[field.key]));
  const submitted = mutation.isPending || mutation.isSuccess;
  return (
    <form
      className="min-w-0 space-y-4 border-t border-line py-3 wrap-anywhere"
      onSubmit={(event) => {
        event.preventDefault();
        if (!unsupported && complete && !submitted) mutation.mutate();
      }}
    >
      <div className="font-medium text-accent"><Markdown text={form.title} /></div>
      {form.fields.map((field) => <AnswerField key={field.key} field={field} value={answer[field.key] ?? ""} disabled={submitted} onChange={(value) => setAnswer((previous) => ({ ...previous, [field.key]: value }))} />)}
      {unsupported && <p role="alert">This question requires a field type not yet supported here.</p>}
      {mutation.error && <p role="alert" className="text-bad">{mutation.error.message}</p>}
      <button type="submit" className={ghostButton} disabled={!complete || unsupported || submitted}>
        {mutation.isPending ? <LoadingIndicator label="Sending…" /> : "Send answer"}
      </button>
    </form>
  );
}

export const RuntimeQuestions = memo(function RuntimeQuestions({ questId, forms }: { questId: string; forms: RuntimeForm[] | undefined }) {
  if (!forms?.length) return null;
  return (
    <section aria-label="Agent questions" className="my-3 min-w-0 border border-line bg-panel px-3">
      <h3 className="py-3 font-medium">Agent questions</h3>
      {forms.map((form) => <Question key={JSON.stringify([form.sessionID, form.id])} questId={questId} form={form} />)}
    </section>
  );
});
