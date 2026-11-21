import { useEffect, useRef, useState, type ReactNode } from "react";
import { findStep } from "../yaml-steps";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryDetail, RegistryKind, Scope } from "../api-types";
import type { FieldSpec } from "../fields";
import { asString, getPath, setPath, unsetPath, type Json } from "../json";
import { schemaFields } from "../schema-form";
import { useScope } from "../scope";
import { button, dangerButton, field, fieldLabel, ghostButton, meta, primaryButton, sysWindow } from "../ui";
import { EnabledBadge, SourceBadge } from "./Badge";
import { ConfirmDialog } from "./ConfirmDialog";
import { ProblemList, WarningList } from "./EmptyState";
import { FieldInput } from "./FieldInput";
import { useToast } from "./Toast";

export interface Template {
  value: Json;
  raw: string;
}

export interface EditorContext {
  revealStep: (id: string) => void;
}

interface Props {
  kind: RegistryKind;
  noun: string;
  entry: EntryDetail | null;
  fields: FieldSpec[] | null;
  template: Template;
  above?: (entry: EntryDetail, ctx: EditorContext) => ReactNode;
  below?: (entry: EntryDetail) => ReactNode;
  onSaved: (id: string) => void;
  onDeleted: () => void;
}

export function scopeLabel(scope: Scope, repoName: string | null): string {
  if (scope.scope === "project" && scope.repo !== null) return `project ${repoName ?? scope.repo} (.arise)`;
  return "user (~/.arise)";
}

const CONCEPT: Record<string, string> = { bots: "agents", notifiers: "channels" };

function conceptOf(kind: RegistryKind): string {
  return CONCEPT[kind] ?? kind;
}

function draftOf(entry: EntryDetail | null, template: Template): Json {
  if (entry?.doc !== undefined && entry.doc !== null) return entry.doc;
  if (entry) return entry.value;
  return template.value;
}

function rawOf(entry: EntryDetail | null, template: Template): string {
  if (!entry) return template.raw;
  const files = Object.entries(entry.files);
  const main = files.find(([p]) => p.endsWith("SKILL.md")) ?? files.find(([p]) => /\.ya?ml$/.test(p));
  return main?.[1] ?? template.raw;
}

type Mode = "form" | "raw";

const title = "min-w-0 font-display text-2xl leading-tight font-semibold tracking-[0.02em] wrap-anywhere";

function useSave(kind: RegistryKind, onSaved: (id: string) => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const { scope } = useScope();
  const [problems, setProblems] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: (input: { id: string; body: Parameters<typeof api.registrySave>[3] }) =>
      api.registrySave(kind, input.id, scope, input.body),
    onSuccess: (res) => {
      setProblems(res.reloadProblems);
      toast.push("ok", `Saved ${res.id} to ${res.scope}`);
      void qc.invalidateQueries({ queryKey: ["registry"] });
      onSaved(res.id);
    },
    onError: (err) => setProblems(problemsOf(err)),
  });
  return { save, problems, setProblems };
}

function Body({ spec, draft, onChange }: { spec: FieldSpec[]; draft: Json; onChange: (key: string, value: unknown) => void }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {spec.map((f) => {
        const wide = f.wide === true || f.kind === "textarea" || f.kind === "refs" || f.kind === "json" || f.kind === "map";
        return (
          <div key={f.key} className={wide ? "md:col-span-2" : ""}>
            <FieldInput spec={f} value={getPath(draft, f.key)} onChange={(v) => onChange(f.key, v)} />
          </div>
        );
      })}
    </div>
  );
}

export function RegistryEditor({ kind, noun, entry, fields, template, above, below, onSaved, onDeleted }: Props) {
  const qc = useQueryClient();
  const toast = useToast();
  const { scope } = useScope();
  const schema = useQuery({
    queryKey: ["registry", "schema", kind],
    queryFn: () => api.registrySchema(conceptOf(kind)),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const spec = fields ?? (schema.data === undefined ? null : schemaFields(schema.data));
  const [newId, setNewId] = useState("");
  const [mode, setMode] = useState<Mode>(fields === null ? "raw" : "form");
  const [draft, setDraft] = useState<Json>(draftOf(entry, template));
  const [raw, setRaw] = useState(rawOf(entry, template));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [copyId, setCopyId] = useState("");
  const { save, problems, setProblems } = useSave(kind, onSaved);
  const area = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const ctx: EditorContext = {
    revealStep: (stepId) => {
      setMode("raw");
      setPending(stepId);
    },
  };
  useEffect(() => {
    const el = area.current;
    if (pending === null || mode !== "raw" || el === null) return;
    setPending(null);
    const found = findStep(raw, pending);
    if (found === null) return;
    const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
    el.setSelectionRange(found.start, found.end);
    el.scrollTop = Math.max(0, found.line * lineHeight - lineHeight * 2);
  }, [pending, mode, raw]);
  const id = entry ? entry.id : newId.trim();
  const change = (key: string, value: unknown) => setDraft((cur) => (value === undefined ? unsetPath(cur, key) : setPath(cur, key, value)));
  const submit = () => {
    if (id === "") {
      setProblems([`Enter an id for the new ${noun}`]);
      return;
    }
    const system = kind === "bots" ? asString(draft.system) : undefined;
    save.mutate({ id, body: mode === "raw" ? { raw, system: system === "" ? undefined : system } : { value: draft } });
  };
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.registryToggle(kind, id, scope, enabled),
    onSuccess: (res) => {
      toast.push("ok", `${res.id} ${res.entry.enabled ? "enabled" : "disabled"}`);
      void qc.invalidateQueries({ queryKey: ["registry"] });
    },
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const remove = useMutation({
    mutationFn: () => api.registryDelete(kind, id, scope),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.push("ok", `Deleted ${id}`);
      void qc.invalidateQueries({ queryKey: ["registry"] });
      onDeleted();
    },
    onError: (err) => {
      setConfirmDelete(false);
      toast.push("error", problemsOf(err).join("; "));
    },
  });
  const copy = useMutation({
    mutationFn: () => api.registrySave(kind, copyId.trim(), scope, { value: { ...draft, id: copyId.trim() } }),
    onSuccess: (res) => {
      setDuplicating(false);
      toast.push("ok", `Duplicated as ${res.id}`);
      void qc.invalidateQueries({ queryKey: ["registry"] });
      onSaved(res.id);
    },
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const builtin = entry?.source === "builtin";
  const heading = entry ? entry.id : `New ${noun}`;
  return (
    <section className={`${sysWindow} flex min-w-0 flex-col gap-4 p-5 max-sm:px-3.5`} aria-label={`${noun} editor`}>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className={title}>{heading}</h2>
        {entry && <SourceBadge source={entry.source} />}
        {entry && <EnabledBadge enabled={entry.enabled} />}
        <span className="flex flex-wrap gap-2 sm:ml-auto">
          {spec !== null && (
            <button
              type="button"
              className={ghostButton}
              onClick={() => setMode(mode === "form" ? "raw" : "form")}
              aria-pressed={mode === "raw"}
            >
              {mode === "form" ? "Raw YAML" : "Form"}
            </button>
          )}
          {entry && (
            <>
              <button type="button" className={button} disabled={toggle.isPending} onClick={() => toggle.mutate(!entry.enabled)}>
                {entry.enabled ? "Disable" : "Enable"}
              </button>
              <button type="button" className={button} onClick={() => setDuplicating(true)}>
                Duplicate
              </button>
              <button
                type="button"
                data-delete=""
                className={dangerButton}
                disabled={builtin}
                title={builtin ? "Builtin entries cannot be deleted. Disable them instead." : undefined}
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
            </>
          )}
        </span>
      </header>
      {entry && <p className={`${meta} -mt-2 break-all`}>{entry.path}</p>}
      {!entry && (
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Id</span>
          <input
            className={`${field} font-mono`}
            value={newId}
            onChange={(e) => setNewId(e.target.value)}
            placeholder="lowercase-with-dashes"
          />
        </label>
      )}
      {entry && entry.problems.length > 0 && <ProblemList problems={entry.problems} />}
      {entry && <WarningList warnings={entry.warnings} />}
      {entry && above?.(entry, ctx)}
      {mode === "form" && spec !== null && <Body spec={spec} draft={draft} onChange={change} />}
      {mode === "raw" && (
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabel}>{kind === "skills" ? "SKILL.md" : "YAML"}</span>
          <textarea
            ref={area}
            className={`${field} min-h-80 w-full resize-y font-mono text-sm`}
            spellCheck={false}
            rows={18}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
          />
        </label>
      )}
      <ProblemList problems={problems} />
      <div className="-mx-5 flex flex-wrap items-center gap-3 border-t border-line px-5 pt-4 max-sm:-mx-3.5 max-sm:px-3.5">
        <button type="button" className={primaryButton} disabled={save.isPending} onClick={submit}>
          {save.isPending ? "Saving…" : "Save"}
        </button>
      </div>
      {entry && below?.(entry)}
      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${id}?`}
          confirmLabel="Delete"
          danger
          disabled={remove.isPending}
          onConfirm={() => remove.mutate()}
          onCancel={() => setConfirmDelete(false)}
        >
          <p className="text-md text-muted">Removes the {noun} files from the selected scope. This cannot be undone.</p>
        </ConfirmDialog>
      )}
      {duplicating && (
        <ConfirmDialog
          title={`Duplicate ${id}`}
          confirmLabel="Duplicate"
          disabled={copy.isPending || copyId.trim() === ""}
          onConfirm={() => copy.mutate()}
          onCancel={() => setDuplicating(false)}
        >
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabel}>New id</span>
            <input className={`${field} font-mono`} value={copyId} onChange={(e) => setCopyId(e.target.value)} />
          </label>
        </ConfirmDialog>
      )}
    </section>
  );
}
