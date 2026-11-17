import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { FieldSpec } from "../fields";
import { asNumber, asString, asStringMap, asStrings, listToText, mapToText, parseJson, textToList, textToMap } from "../json";
import { useScope } from "../scope";
import { field } from "../ui";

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
  if (all.length === 0) return <span className="text-sm text-muted">No {spec.refKind} defined yet</span>;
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
            className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors ${on ? "border-accent/60 bg-accent/18 text-fg" : "border-line text-muted hover:border-line-2"}`}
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
    <select className={fieldClass} value={current} onChange={(e) => onChange(e.target.value)} aria-label={spec.label}>
      <option value="">none</option>
      {all.map((id) => (
        <option key={id} value={id}>
          {id}
        </option>
      ))}
    </select>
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
        <select
          className={fieldClass}
          value={asString(value)}
          onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
        >
          <option value="">{spec.placeholder ? `default (${spec.placeholder})` : "unset"}</option>
          {(spec.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    case "bool":
      return (
        <select
          className={fieldClass}
          value={typeof value === "boolean" ? String(value) : ""}
          onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value === "true")}
        >
          <option value="">{spec.placeholder ? `default (${spec.placeholder})` : "unset"}</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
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
      <span className="text-xs font-medium tracking-wide text-muted capitalize">{spec.label}</span>
      <Control {...props} />
      {spec.hint && <span className="text-xs text-dim">{spec.hint}</span>}
    </Wrapper>
  );
}
