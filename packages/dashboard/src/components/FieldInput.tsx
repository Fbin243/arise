import { useState } from "react";
import { api } from "../api";
import type { FieldSpec } from "../fields";
import { asNumber, asString, asStringMap, asStrings, listToText, mapToText, parseJson, textToList, textToMap } from "../json";
import { useScope } from "../scope";
import { CodeEditor } from "./CodeEditor";
import { Dropdown } from "./Dropdown";
import { ModelSelect } from "./ModelSelect";
import { field, fieldLabel, hint } from "../ui";
import { useLiveQuery, useProtectDraft } from "../refresh-guard";

interface Props {
  spec: FieldSpec;
  value: unknown;
  onChange: (value: unknown) => void;
  onJsonEdit: (error: string | null | undefined) => void;
}

const fieldClass = `${field} w-full`;

function useRefOptions(spec: FieldSpec): string[] {
  const { scope } = useScope();
  const kind = spec.refKind;
  const { data, isPlaceholderData } = useLiveQuery({
    queryKey: ["registry", "list", kind, scope.repo],
    queryFn: () => api.registryList(kind ?? "agents", scope.repo),
    enabled: kind !== undefined,
  });
  return isPlaceholderData ? [] : (data?.items ?? []).map((e) => e.id);
}

function Refs({ spec, value, onChange }: Props) {
  const options = useRefOptions(spec);
  const selected = asStrings(value);
  const all = [...new Set([...options, ...selected])];
  if (all.length === 0) return <span className="text-xs text-dim">None defined</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {all.map((id) => {
        const on = selected.includes(id);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((s) => s !== id) : [...selected, id])}
            className={`min-h-7 cursor-pointer border px-2.5 py-0.5 font-mono text-xs transition-colors duration-150 ${on ? "border-accent bg-accent/12 text-accent" : "border-line-2 text-muted hover:border-accent/60 hover:text-fg"}`}
          >
            {id}
          </button>
        );
      })}
    </div>
  );
}

function RefSelect({ spec, value, onChange }: Props) {
  const options = useRefOptions(spec);
  const current = asString(value);
  const all = current === "" || options.includes(current) ? options : [current, ...options];
  return (
    <Dropdown
      label={spec.label}
      className="w-full"
      value={current}
      options={[{ value: "", label: "none" }, ...all.map((id) => ({ value: id, label: id }))]}
      onChange={onChange}
    />
  );
}

function JsonField({ spec, value, onChange, onJsonEdit }: Props) {
  const source = JSON.stringify(value, null, 2) ?? "";
  const [input, setInput] = useState<{ text: string; parsed: string; base: string; error: string | null } | null>(null);
  const current = input !== null && (input.error !== null || input.parsed === source) ? input : null;
  if (input !== current) setInput(current);
  useProtectDraft(current !== null && (current.error !== null || current.text !== source), false, () => {
    setInput(null);
    onJsonEdit(undefined);
  });
  return (
    <>
      <CodeEditor
        language="json"
        minHeight={`${String(Math.max(spec.rows ?? 4, 3) * 1.6 + 0.75)}rem`}
        value={current?.text ?? source}
        ariaLabel={spec.label}
        onChange={(next) => {
          const base = current?.base ?? source;
          const parsed = next.trim() === "" ? { ok: true as const, value: undefined } : parseJson(next);
          const error = parsed.ok ? null : parsed.error;
          onJsonEdit(next === base ? undefined : error);
          if (parsed.ok) {
            setInput({ text: next, parsed: JSON.stringify(parsed.value, null, 2) ?? "", base, error: null });
            onChange(parsed.value);
          } else {
            setInput({ text: next, parsed: source, base, error: parsed.error });
          }
        }}
      />
      {current?.error && <span className="text-xs text-bad">{current.error}</span>}
    </>
  );
}

const UNSET = (placeholder: string | undefined): string => (placeholder ? `default (${placeholder})` : "unset");

function TextField({ spec, value, onChange }: Props) {
  return (
    <input
      className={`${fieldClass} ${spec.mono ? "font-mono" : ""}`}
      value={asString(value)}
      placeholder={spec.placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function NumberField({ spec, value, onChange }: Props) {
  return (
    <input
      type="number"
      className={fieldClass}
      value={value === undefined ? "" : asNumber(value)}
      placeholder={spec.placeholder}
      onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
    />
  );
}

function TextareaField({ spec, value, onChange }: Props) {
  return (
    <textarea
      className={`${fieldClass} resize-y ${spec.mono ? "font-mono text-sm" : ""}`}
      rows={spec.rows ?? 5}
      value={asString(value)}
      placeholder={spec.placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function SelectField({ spec, value, onChange }: Props) {
  return (
    <Dropdown
      label={spec.label}
      className="w-full"
      value={asString(value)}
      options={[{ value: "", label: UNSET(spec.placeholder) }, ...(spec.options ?? []).map((o) => ({ value: o, label: o }))]}
      onChange={(v) => onChange(v === "" ? undefined : v)}
    />
  );
}

function BoolField({ spec, value, onChange }: Props) {
  return (
    <Dropdown
      label={spec.label}
      className="w-full"
      value={typeof value === "boolean" ? String(value) : ""}
      options={[
        { value: "", label: UNSET(spec.placeholder) },
        { value: "true", label: "true" },
        { value: "false", label: "false" },
      ]}
      onChange={(v) => onChange(v === "" ? undefined : v === "true")}
    />
  );
}

function ListField({ spec, value, onChange }: Props) {
  return (
    <input
      className={`${fieldClass} font-mono`}
      value={listToText(asStrings(value))}
      placeholder={spec.placeholder ?? "comma separated"}
      onChange={(e) => onChange(e.target.value.trim() === "" ? undefined : textToList(e.target.value))}
    />
  );
}

function MapField({ spec, value, onChange }: Props) {
  return (
    <textarea
      className={`${fieldClass} font-mono text-sm`}
      rows={spec.rows ?? 3}
      value={mapToText(asStringMap(value))}
      placeholder="NAME=VALUE, one per line"
      onChange={(e) => onChange(textToMap(e.target.value))}
    />
  );
}

function Control(props: Props) {
  switch (props.spec.kind) {
    case "text":
      return <TextField {...props} />;
    case "model":
      return <ModelSelect label={props.spec.label} value={props.value} onChange={props.onChange} />;
    case "number":
      return <NumberField {...props} />;
    case "textarea":
      return <TextareaField {...props} />;
    case "select":
      return <SelectField {...props} />;
    case "bool":
      return <BoolField {...props} />;
    case "list":
      return <ListField {...props} />;
    case "map":
      return <MapField {...props} />;
    case "json":
      return <JsonField {...props} />;
    case "refs":
      return <Refs {...props} />;
    case "ref":
      return <RefSelect {...props} />;
  }
}

export function FieldInput(props: Props) {
  const { spec } = props;
  const group = spec.kind === "refs";
  const Wrapper = group ? "div" : "label";
  return (
    <Wrapper className="flex flex-col gap-1.5">
      <span className={`${fieldLabel} first-letter:uppercase`}>{spec.label}</span>
      <Control {...props} />
      {spec.hint && <span className={hint}>{spec.hint}</span>}
    </Wrapper>
  );
}
