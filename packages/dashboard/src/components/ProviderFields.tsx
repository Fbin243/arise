import { useState } from "react";
import { type Answer, type LoginField, fieldVisible, numericBound, safeWebUrl } from "../provider-form";
import { field, fieldLabel } from "../ui";
import { ExternalLink } from "./ExternalLink";

interface Props {
  input: LoginField;
  answer: Answer;
  onChange: (value: Answer[string]) => void;
}

function StringField({ input, answer, onChange }: Props) {
  const value = answer[input.key];
  const options = input.options ?? [];
  const listId = `provider-options-${input.key}`;
  if (options.length > 0 && !input.custom) return (
    <select className={field} value={typeof value === "string" ? value : ""} required={input.required}
      onChange={(e) => onChange(e.target.value)}>
      <option value="">Select an option</option>
      {options.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
    </select>
  );
  return (
    <>
      <input className={field} type={stringInputType(input.format)} autoComplete="off"
        value={typeof value === "string" ? value : ""} required={input.required} placeholder={input.placeholder}
        minLength={input.minLength} maxLength={input.maxLength} pattern={input.pattern}
        list={options.length > 0 ? listId : undefined} onChange={(e) => onChange(e.target.value)} />
      {options.length > 0 && <datalist id={listId}>{options.map((entry) =>
        <option key={entry.value} value={entry.value}>{entry.label}</option>)}</datalist>}
    </>
  );
}

function MultiField({ input, answer, onChange }: Props) {
  const value = answer[input.key];
  const selected = Array.isArray(value) ? value : [];
  const [draft, setDraft] = useState(selected.join(", "));
  if (input.custom) return <input className={field} value={draft} placeholder="Comma-separated values"
    required={input.required} onChange={(e) => {
      setDraft(e.target.value);
      onChange(e.target.value.split(",").map((item) => item.trim()).filter(Boolean));
    }} />;
  return (
    <select multiple className={field} value={selected} required={input.required}
      onChange={(e) => onChange(Array.from(e.target.selectedOptions, (option) => option.value))}>
      {(input.options ?? []).map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
    </select>
  );
}

function FieldControl(props: Props) {
  const { input, answer, onChange } = props;
  const value = answer[input.key];
  switch (input.type) {
    case "string": return <StringField {...props} />;
    case "multiselect": return <MultiField {...props} />;
    case "boolean": return <input type="checkbox" checked={value === true}
      onChange={(e) => onChange(e.target.checked)} className="size-4 accent-accent" />;
    case "integer":
    case "number": return <input type="number" className={field} required={input.required}
      step={input.type === "integer" ? 1 : "any"} min={numericBound(input.minimum)} max={numericBound(input.maximum)}
      value={typeof value === "number" || typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? "" : e.target.valueAsNumber)} />;
    case "external": return null;
  }
}

function stringInputType(format: LoginField["format"]): string {
  if (format === "uri") return "url";
  if (format === "date-time") return "text";
  return format ?? "text";
}

export function ProviderFields({ fields, answer, onChange }: {
  fields: LoginField[];
  answer: Answer;
  onChange: (key: string, value: Answer[string]) => void;
}) {
  return fields.filter((input) => fieldVisible(input, answer)).map((input) => {
    if (input.type === "external") {
      const url = safeWebUrl(input.url);
      return <div key={input.key} className="grid gap-1">
        {url && <ExternalLink href={url}>{input.title ?? "Open instructions"} ↗</ExternalLink>}
        {input.description && <p className="text-xs text-muted">{input.description}</p>}
      </div>;
    }
    return <label key={input.key} className="grid gap-1.5">
      <span className={fieldLabel}>{input.title ?? input.key}{input.required ? " *" : ""}</span>
      <FieldControl input={input} answer={answer} onChange={(value) => onChange(input.key, value)} />
      {input.description && <span className="text-xs text-muted">{input.description}</span>}
    </label>;
  });
}
