import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ActionLabel } from "./Icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryDetail, RegistryKind, Scope } from "../api";
import { useEditorDraft } from "../editor-draft";
import type { FieldSpec } from "../fields";
import { asString, getPath, setPath, unsetPath, type Json } from "../json";
import { schemaFields } from "../schema-form";
import { pipelineGraphQuery, registryValidation } from "../registry-validation";
import { useProtectDraft } from "../refresh-guard";
import { useScope } from "../scope";
import { button, dangerButton, field, fieldLabel, ghostButton, meta, sysWindow } from "../ui";
import { EnabledBadge, SourceBadge } from "./Badge";
import { CodeEditor } from "./CodeEditor";
import { ConfirmDialog } from "./ConfirmDialog";
import { Presence } from "./Presence";
import { ProblemList, WarningList } from "./EmptyState";
import { FieldInput } from "./FieldInput";
import { useToast } from "./Toast";
import { EditorLayout } from "./EditorLayout";

export interface Template {
  value: Json;
  raw: string;
}

export interface EditorContext {
  focusYaml: () => void;
  readYaml: () => string;
  updateYaml: (raw: string) => void;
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

function useSave(kind: RegistryKind, onSaved: (id: string) => void, acknowledge: (entry: EntryDetail) => void) {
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
      const current = qc.setQueryData<EntryDetail>(["registry", "get", kind, res.id, scope.repo], res.entry);
      acknowledge(current ?? res.entry);
      void qc.invalidateQueries({ queryKey: ["registry", "list", kind] });
      if (kind === "pipelines") void qc.invalidateQueries({ queryKey: pipelineGraphQuery(res.entry, scope.repo).queryKey, exact: true });
      onSaved(res.id);
    },
    onError: (err) => setProblems(problemsOf(err)),
  });
  return { save, problems, setProblems };
}

type JsonEdit = (key: string, error: string | null | undefined) => void;

const EditorField = memo(function EditorField({ spec, value, onChange, onJsonEdit }: {
  spec: FieldSpec; value: unknown; onChange: (key: string, value: unknown) => void; onJsonEdit: JsonEdit;
}) {
  const change = useCallback((next: unknown) => onChange(spec.key, next), [onChange, spec.key]);
  const edit = useCallback((error: string | null | undefined) => onJsonEdit(spec.label, error), [onJsonEdit, spec.label]);
  const wide = spec.wide === true || ["textarea", "refs", "json", "map"].includes(spec.kind);
  return <div className={wide ? "md:col-span-2" : ""}><FieldInput spec={spec} value={value} onChange={change} onJsonEdit={edit} /></div>;
});

function Body({ spec, draft, onChange, onJsonEdit }: {
  spec: FieldSpec[]; draft: Json; onChange: (key: string, value: unknown) => void; onJsonEdit: JsonEdit;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {spec.map((field) => <EditorField key={field.key} spec={field} value={getPath(draft, field.key)} onChange={onChange} onJsonEdit={onJsonEdit} />)}
    </div>
  );
}

function useYamlActions(
  area: RefObject<HTMLElement | null>,
  { raw, setRaw, setMode }: ReturnType<typeof useRegistryDraft>,
): EditorContext {
  const latest = useRef(raw);
  const pendingFocus = useRef(false);
  useLayoutEffect(() => {
    latest.current = raw;
    if (!pendingFocus.current || area.current === null) return;
    pendingFocus.current = false;
    area.current.focus();
  });
  const focusYaml = useCallback(() => {
    if (area.current !== null) {
      area.current.focus();
      return;
    }
    pendingFocus.current = true;
    setMode("raw");
  }, [area, setMode]);
  return useMemo(() => ({
    focusYaml,
    readYaml: () => latest.current,
    updateYaml: (next) => {
      latest.current = next;
      setRaw(next);
      setMode("raw");
    },
  }), [focusYaml, setMode, setRaw]);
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

interface SecondaryProps {
  entry: EntryDetail | null;
  spec: FieldSpec[] | null;
  mode: Mode;
  actions: Actions;
  onMode: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function RegistrySecondary({ entry, spec, mode, actions, onMode, onDuplicate, onDelete }: SecondaryProps) {
  const builtin = entry?.source === "builtin";
  return (
    <>
      {entry && <SourceBadge source={entry.source} />}
      {entry && <EnabledBadge enabled={entry.enabled} />}
      {spec !== null && (
        <button type="button" className={ghostButton} onClick={onMode} aria-pressed={mode === "raw"}>
          <ActionLabel icon={mode === "form" ? "code" : "list"} label={mode === "form" ? "Raw YAML" : "Form"} />
        </button>
      )}
      {entry && (
        <>
          <button type="button" className={button} disabled={actions.toggle.isPending} onClick={() => actions.toggle.mutate(!entry.enabled)}>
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
    </>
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

function useRegistryDraft({ kind, noun, entry, fields, template, onSaved }: Props) {
  const { scope } = useScope();
  const client = useQueryClient();
  const schema = useQuery({
    queryKey: ["registry", "schema", kind],
    queryFn: () => api.registrySchema(conceptOf(kind)),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const spec = useMemo(() => fields ?? (schema.data === undefined ? null : schemaFields(schema.data)), [fields, schema.data]);
  const [newId, setNewId] = useState("");
  const [mode, updateMode] = useState<Mode>(fields === null ? "raw" : "form");
  const sourceValue = useMemo(() => draftOf(entry, template), [entry, template]);
  const sourceRaw = useMemo(() => rawOf(entry, template), [entry, template]);
  const { value: draft, set: setDraft, reset: resetDraft, dirty: formDirty } = useEditorDraft(sourceValue);
  const { value: raw, set: setRaw, reset: resetRaw, dirty: rawDirty } = useEditorDraft(sourceRaw);
  const [jsonEdits, setJsonEdits] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  const setMode = useCallback((next: Mode) => {
    updateMode(next);
    setJsonEdits((current) => current.size === 0 ? current : new Map());
  }, []);
  const reset = (next: EntryDetail | null) => {
    resetDraft(next === entry ? sourceValue : draftOf(next, template));
    resetRaw(rawOf(next, template));
    setJsonEdits((current) => current.size === 0 ? current : new Map());
    setNewId("");
  };
  const { save, problems, setProblems } = useSave(kind, onSaved, reset);
  const id = entry ? entry.id : newId.trim();
  const change = useCallback((key: string, value: unknown) => setDraft((cur) => (value === undefined ? unsetPath(cur, key) : setPath(cur, key, value))), [setDraft]);
  const editJson = useCallback<JsonEdit>((key, error) => setJsonEdits((current) => {
    const next = new Map(current);
    if (error === undefined) next.delete(key);
    else next.set(key, error);
    return next;
  }), []);
  const submit = () => {
    if (id === "") {
      setProblems([`Enter an id for the new ${noun}`]);
      return;
    }
    const system = kind === "agents" ? asString(draft["system"]) : undefined;
    save.mutate({ id, body: mode === "raw" ? { raw, system: system === "" ? undefined : system } : { value: draft } });
  };
  const validation = registryValidation({ kind, entry, scope, draft: { id, mode, value: draft, raw, jsonEdits }, sourceRaw, sourceValue, client });
  const discard = () => { reset(entry); setProblems([]); };
  const dirty = formDirty || rawDirty || newId !== "" || jsonEdits.size > 0;
  return { scope, spec, id, newId, setNewId, mode, setMode, draft, raw, setRaw, change, editJson, submit, save, problems, validation, discard, dirty };
}

function RegistryFields({ kind, entry, model, area, before }: {
  kind: RegistryKind; entry: EntryDetail | null; model: ReturnType<typeof useRegistryDraft>;
  area: RefObject<HTMLElement | null>; before: ReactNode;
}) {
  return (
    <fieldset disabled={model.save.isPending} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      {entry && <p className={`${meta} -mt-2 break-all`}>{entry.path}</p>}
      {!entry && (
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Id</span>
          <input
            className={`${field} font-mono`}
            value={model.newId}
            onChange={(e) => model.setNewId(e.target.value)}
            placeholder="lowercase-with-dashes"
          />
        </label>
      )}
      {entry && entry.problems.length > 0 && <ProblemList problems={entry.problems} />}
      {entry && <WarningList warnings={entry.warnings} />}
      {before}
      {model.mode === "form" && model.spec !== null && <Body spec={model.spec} draft={model.draft} onChange={model.change} onJsonEdit={model.editJson} />}
      {model.mode === "raw" && (
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabel}>{kind === "skills" ? "SKILL.md" : "YAML"}</span>
          <CodeEditor
            focusRef={area}
            language={kind === "skills" ? "markdown" : "yaml"}
            ariaLabel={kind === "skills" ? "SKILL.md" : "YAML"}
            minHeight="20rem"
            disabled={model.save.isPending}
            value={model.raw}
            onChange={model.setRaw}
          />
        </label>
      )}
      <ProblemList problems={model.problems} />
    </fieldset>
  );
}

export function RegistryEditor(props: Props) {
  const { kind, noun, entry, above, below, onSaved, onDeleted } = props;
  const model = useRegistryDraft(props);
  const { id, scope, draft, mode, setMode, spec, submit, save, validation } = model;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [copyId, setCopyId] = useState("");
  const area = useRef<HTMLElement>(null);
  const yaml = useYamlActions(area, model);
  const before = useMemo(() => entry && above?.(entry, yaml), [entry, above, yaml]);
  const after = useMemo(() => entry && below?.(entry), [entry, below]);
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
  useProtectDraft(model.dirty || (duplicating && copyId !== ""),
    save.isPending || actions.toggle.isPending || actions.remove.isPending || actions.copy.isPending,
    () => { model.discard(); setCopyId(""); setDuplicating(false); });
  return (
    <EditorLayout
      className={`${sysWindow} flex min-w-0 flex-col gap-4 p-5 max-sm:px-3.5`}
      label={`${noun} editor`}
      heading={entry?.id ?? `New ${noun}`}
      secondary={<RegistrySecondary entry={entry} spec={spec} mode={mode} actions={actions}
        onMode={() => setMode(mode === "form" ? "raw" : "form")} onDuplicate={() => setDuplicating(true)} onDelete={() => setConfirmDelete(true)} />}
      save={{ onClick: submit, pending: save.isPending, failed: save.isError }}
      validation={validation}
    >
      <RegistryFields kind={kind} entry={entry} model={model} area={area} before={before} />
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
    </EditorLayout>
  );
}
