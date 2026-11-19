import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { FieldSpec } from "../fields";
import { asNumber, asString, asStringMap, asStrings, listToText, mapToText, parseJson, textToList, textToMap } from "../json";
import { useScope } from "../scope";
import { Dropdown } from "./Dropdown";
import { field, fieldLabel, hint } from "../ui";

interface Props {
  spec: FieldSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}

const fieldClass = `${field} w-full`;

function useRefOptions(spec: FieldSpec): string[] {
  const { scope } = useScope();
  const kind = spec.refKind;
  const { data } = useQuery({
    queryKey: ["registry", "list", kind, scope.repo],
    queryFn: () => api.registryList(kind ?? "bots", scope.repo),
    enabled: kind !== undefined,
  });
  return (data?.items ?? []).map((e) => e.id);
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

export function groupModels(refs: string[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const ref of refs) {
    const provider = ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "other";
    out.set(provider, [...(out.get(provider) ?? []), ref]);
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function ModelSelect({ spec, value, onChange }: Props) {
  const { data } = useQuery({ queryKey: ["models"], queryFn: api.models });
  const current = asString(value);
  const available = (data?.available ?? []).map((m) => m.ref);
  const groups = groupModels(available);
  return (
    <Dropdown
      label={spec.label}
      className="w-full"
      value={current}
      options={[
        ...(current === "" || available.includes(current) ? [] : [{ value: current, label: current }]),
        ...groups.flatMap(([provider, refs]) =>
          refs.map((ref) => ({ value: ref, label: ref.slice(provider.length + 1), group: provider })),
        ),
      ]}
      onChange={onChange}
    />
  );
}

function JsonField({ spec, value, onChange }: Props) {
  const [text, setText] = useState(() => (value === undefined ? "" : JSON.stringify(value, null, 2)));
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <textarea
        className={`${fieldClass} font-mono text-sm`}
        rows={spec.rows ?? 4}
        value={text}
        aria-label={spec.label}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (next.trim() === "") {
            setError(null);
            onChange(undefined);
            return;
          }
          const parsed = parseJson(next);
          setError(parsed.ok ? null : parsed.error);
          if (parsed.ok) onChange(parsed.value);
        }}
      />
      {error && <span className="text-xs text-bad">{error}</span>}
    </>
  );
}

function Control(props: Props) {
  const { spec, value, onChange } = props;
  switch (spec.kind) {
    case "text":
      return (
        <input
          className={`${fieldClass} ${spec.mono ? "font-mono" : ""}`}
          value={asString(value)}
          placeholder={spec.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "model":
      return <ModelSelect {...props} />;
    case "number":
      return (
        <input
          type="number"
          className={fieldClass}
          value={value === undefined ? "" : asNumber(value)}
          placeholder={spec.placeholder}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      );
    case "textarea":
      return (
        <textarea
          className={`${fieldClass} resize-y ${spec.mono ? "font-mono text-sm" : ""}`}
          rows={spec.rows ?? 5}
          value={asString(value)}
          placeholder={spec.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "select":
      return (
        <Dropdown
          label={spec.label}
          className="w-full"
          value={asString(value)}
          options={[
            { value: "", label: spec.placeholder ? `default (${spec.placeholder})` : "unset" },
            ...(spec.options ?? []).map((o) => ({ value: o, label: o })),
          ]}
          onChange={(v) => onChange(v === "" ? undefined : v)}
        />
      );
    case "bool":
      return (
        <Dropdown
          label={spec.label}
          className="w-full"
          value={typeof value === "boolean" ? String(value) : ""}
          options={[
            { value: "", label: spec.placeholder ? `default (${spec.placeholder})` : "unset" },
            { value: "true", label: "true" },
            { value: "false", label: "false" },
          ]}
          onChange={(v) => onChange(v === "" ? undefined : v === "true")}
        />
      );
    case "list":
      return (
        <input
          className={`${fieldClass} font-mono`}
          value={listToText(asStrings(value))}
          placeholder={spec.placeholder ?? "comma separated"}
          onChange={(e) => onChange(e.target.value.trim() === "" ? undefined : textToList(e.target.value))}
        />
      );
    case "map":
      return (
        <textarea
          className={`${fieldClass} font-mono text-sm`}
          rows={spec.rows ?? 3}
          value={mapToText(asStringMap(value))}
          placeholder="NAME=VALUE, one per line"
          onChange={(e) => onChange(textToMap(e.target.value))}
        />
      );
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
