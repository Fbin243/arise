import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ActionLabel } from "./Icon";
import { findStep } from "../yaml-steps";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryDetail, RegistryKind, Scope } from "../api";
import type { FieldSpec } from "../fields";
import { asString, getPath, setPath, unsetPath, type Json } from "../json";
import { schemaFields } from "../schema-form";
import { useScope } from "../scope";
import { button, dangerButton, field, fieldLabel, ghostButton, meta, sysWindow } from "../ui";
import { EnabledBadge, SourceBadge } from "./Badge";
import { ConfirmDialog } from "./ConfirmDialog";
import { Presence } from "./Presence";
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

function conceptOf(kind: RegistryKind): string {
  return kind;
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

const EditorField = memo(function EditorField({ spec, value, onChange }: {
  spec: FieldSpec; value: unknown; onChange: (key: string, value: unknown) => void;
}) {
  const change = useCallback((next: unknown) => onChange(spec.key, next), [onChange, spec.key]);
  const wide = spec.wide === true || ["textarea", "refs", "json", "map"].includes(spec.kind);
  return <div className={wide ? "md:col-span-2" : ""}><FieldInput spec={spec} value={value} onChange={change} /></div>;
});

function Body({ spec, draft, onChange }: { spec: FieldSpec[]; draft: Json; onChange: (key: string, value: unknown) => void }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {spec.map((field) => <EditorField key={field.key} spec={field} value={getPath(draft, field.key)} onChange={onChange} />)}
    </div>
  );
}

function useRevealStep(area: RefObject<HTMLTextAreaElement | null>, raw: string, mode: Mode, setMode: (mode: Mode) => void) {
  const [pending, setPending] = useState<string | null>(null);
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
  }, [area, pending, mode, raw]);
  return useCallback((stepId: string) => {
    setMode("raw");
    setPending(stepId);
  }, [setMode]);
}

interface ActionDeps {
  kind: RegistryKind;
  id: string;
  scope: Scope;
  draft: Json;
  copyId: string;
  onSaved: (id: string) => void;
  onDeleted: () => void;
  closeDelete: () => void;
  closeCopy: () => void;
}

function useEntryActions(d: ActionDeps) {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => void qc.invalidateQueries({ queryKey: ["registry"] });
  const fail = (err: unknown) => toast.push("error", problemsOf(err).join("; "));
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.registryToggle(d.kind, d.id, d.scope, enabled),
    onSuccess: (res) => {
      toast.push("ok", `${res.id} ${res.entry.enabled ? "enabled" : "disabled"}`);
      refresh();
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api.registryDelete(d.kind, d.id, d.scope),
    onSuccess: () => {
      d.closeDelete();
      toast.push("ok", `Deleted ${d.id}`);
      refresh();
      d.onDeleted();
    },
    onError: (err) => {
      d.closeDelete();
      fail(err);
    },
  });
  const copy = useMutation({
    mutationFn: () => api.registrySave(d.kind, d.copyId.trim(), d.scope, { value: { ...d.draft, id: d.copyId.trim() } }),
    onSuccess: (res) => {
      d.closeCopy();
      toast.push("ok", `Duplicated as ${res.id}`);
      refresh();
      d.onSaved(res.id);
    },
    onError: fail,
  });
  return { toggle, remove, copy };
}

type Actions = ReturnType<typeof useEntryActions>;

interface HeaderProps {
  heading: string;
  entry: EntryDetail | null;
  spec: FieldSpec[] | null;
  mode: Mode;
  actions: Actions;
  onMode: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  saveAction: ReactNode;
}

function EditorHeader({ heading, entry, spec, mode, actions, onMode, onDuplicate, onDelete, saveAction }: HeaderProps) {
  const builtin = entry?.source === "builtin";
  return (
    <header className="flex flex-wrap items-center gap-2">
      <h2 className={title}>{heading}</h2>
      {entry && <SourceBadge source={entry.source} />}
      {entry && <EnabledBadge enabled={entry.enabled} />}
      <span className="flex flex-wrap gap-2 sm:ml-auto">
        {spec !== null && (
          <button type="button" className={ghostButton} onClick={onMode} aria-pressed={mode === "raw"}>
            <ActionLabel icon={mode === "form" ? "code" : "list"} label={mode === "form" ? "Raw YAML" : "Form"} />
          </button>
        )}
        {entry && (
          <>
            <button
              type="button"
              className={button}
              disabled={actions.toggle.isPending}
              onClick={() => actions.toggle.mutate(!entry.enabled)}
            >
              <ActionLabel icon="power" label={entry.enabled ? "Disable" : "Enable"} />
            </button>
            <button type="button" className={button} onClick={onDuplicate}>
              <ActionLabel icon="copy" label="Duplicate" />
            </button>
            <button
              type="button"
              data-delete=""
              className={dangerButton}
              disabled={builtin}
              title={builtin ? "Builtin entries cannot be deleted. Disable them instead." : undefined}
              onClick={onDelete}
            >
              <ActionLabel icon="delete" label="Delete" shortcutAction="delete" />
            </button>
          </>
        )}
        {saveAction}
      </span>
    </header>
  );
}

interface DialogsProps {
  id: string;
  noun: string;
  actions: Actions;
  confirmDelete: boolean;
  duplicating: boolean;
  copyId: string;
  setCopyId: (value: string) => void;
  closeDelete: () => void;
  closeCopy: () => void;
}

function EditorDialogs(p: DialogsProps) {
  return (
    <>
      <Presence show={p.confirmDelete}>
        <ConfirmDialog
          title={`Delete ${p.id}?`}
          confirmLabel="Delete"
          danger
          disabled={p.actions.remove.isPending}
          onConfirm={() => p.actions.remove.mutate()}
          onCancel={p.closeDelete}
        >
          <p className="text-md text-muted">Removes the {p.noun} files from the selected scope. This cannot be undone.</p>
        </ConfirmDialog>
      </Presence>
      <Presence show={p.duplicating}>
        <ConfirmDialog
          title={`Duplicate ${p.id}`}
          confirmLabel="Duplicate"
          disabled={p.actions.copy.isPending || p.copyId.trim() === ""}
          onConfirm={() => p.actions.copy.mutate()}
          onCancel={p.closeCopy}
        >
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabel}>New id</span>
            <input className={`${field} font-mono`} value={p.copyId} onChange={(e) => p.setCopyId(e.target.value)} />
          </label>
        </ConfirmDialog>
      </Presence>
    </>
  );
}

export function RegistryEditor({ kind, noun, entry, fields, template, above, below, onSaved, onDeleted }: Props) {
  const { scope } = useScope();
  const schema = useQuery({
    queryKey: ["registry", "schema", kind],
    queryFn: () => api.registrySchema(conceptOf(kind)),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const spec = useMemo(() => fields ?? (schema.data === undefined ? null : schemaFields(schema.data)), [fields, schema.data]);
  const [newId, setNewId] = useState("");
  const [mode, setMode] = useState<Mode>(fields === null ? "raw" : "form");
  const [draft, setDraft] = useState<Json>(() => draftOf(entry, template));
  const [raw, setRaw] = useState(() => rawOf(entry, template));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [copyId, setCopyId] = useState("");
  const { save, problems, setProblems } = useSave(kind, onSaved);
  const area = useRef<HTMLTextAreaElement>(null);
  const revealStep = useRevealStep(area, raw, mode, setMode);
  const before = useMemo(() => entry && above?.(entry, { revealStep }), [entry, above, revealStep]);
  const after = useMemo(() => entry && below?.(entry), [entry, below]);
  const id = entry ? entry.id : newId.trim();
  const actions = useEntryActions({
    kind,
    id,
    scope,
    draft,
    copyId,
    onSaved,
    onDeleted,
    closeDelete: () => setConfirmDelete(false),
    closeCopy: () => setDuplicating(false),
  });
  const change = useCallback((key: string, value: unknown) => setDraft((cur) => (value === undefined ? unsetPath(cur, key) : setPath(cur, key, value))), []);
  const submit = () => {
    if (id === "") {
      setProblems([`Enter an id for the new ${noun}`]);
      return;
    }
    const system = kind === "agents" ? asString(draft["system"]) : undefined;
    save.mutate({ id, body: mode === "raw" ? { raw, system: system === "" ? undefined : system } : { value: draft } });
  };
  const saveAction = (
    <button type="button" className="icon-action text-ok" disabled={save.isPending} onClick={submit}>
      <ActionLabel icon={save.isPending ? "loader" : "saveAll"} label={save.isPending ? "Saving…" : "Save"} busy={save.isPending} />
    </button>
  );
  return (
    <section className={`${sysWindow} flex min-w-0 flex-col gap-4 p-5 max-sm:px-3.5`} aria-label={`${noun} editor`}>
      <EditorHeader
        heading={entry ? entry.id : `New ${noun}`}
        entry={entry}
        spec={spec}
        mode={mode}
        actions={actions}
        onMode={() => setMode(mode === "form" ? "raw" : "form")}
        onDuplicate={() => setDuplicating(true)}
        onDelete={() => setConfirmDelete(true)}
        saveAction={saveAction}
      />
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
      {before}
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
        {saveAction}
      </div>
      {after}
      <EditorDialogs
        id={id}
        noun={noun}
        actions={actions}
        confirmDelete={confirmDelete}
        duplicating={duplicating}
        copyId={copyId}
        setCopyId={setCopyId}
        closeDelete={() => setConfirmDelete(false)}
        closeCopy={() => setDuplicating(false)}
      />
    </section>
  );
}
