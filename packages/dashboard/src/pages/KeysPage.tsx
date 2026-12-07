import { IconButton } from "../components/IconButton";
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EditorLayout } from "../components/EditorLayout";
import { Presence } from "../components/Presence";
import { Reveal } from "../components/Reveal";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { FilterBar } from "../components/FilterBar";
import { PageLayout, PageTitle } from "../components/Page";
import { Pager, usePaging } from "../components/Pager";
import { matchesQuery } from "../filter";
import { draftResult } from "../editor-validation";
import { useToast } from "../components/Toast";
import { field, fieldLabel, reason, surface, sysWindow } from "../ui";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function keyText(key: { name: string; redacted: string; length: number }): string {
  return `${key.name}\n${key.redacted}\n${key.length} chars`;
}

export function validKeyName(name: string): boolean {
  return NAME.test(name);
}

export function KeysPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");
  const nameErrorId = useId();
  const [value, setValue] = useState("");
  const [text, setText] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const query = useQuery({ queryKey: ["keys"], queryFn: api.keys });
  const set = useMutation({
    mutationFn: () => api.setKey(name.trim(), value),
    onSuccess: (res) => {
      setValue("");
      setName("");
      setProblems([]);
      toast.push("ok", res.created ? `Added ${res.name}` : `Updated ${res.name}`);
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (err) => setProblems(problemsOf(err)),
  });
  const del = useMutation({
    mutationFn: (key: string) => api.deleteKey(key),
    onSuccess: () => {
      setRemoving(null);
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (err) => {
      setRemoving(null);
      toast.push("error", problemsOf(err).join("; "));
    },
  });
  const keys = (query.data ?? []).filter((k) => matchesQuery(text, k.name));
  const paging = usePaging(keys, "Keys", text, keyText);
  const nameError = validKeyName(name.trim()) ? undefined : "Enter a valid environment variable name.";
  const showNameError = name !== "" && nameError !== undefined;
  const checks = nameError ? [nameError] : [];
  if (value === "" || value.includes("\n")) checks.push("Enter a non-empty, single-line value.");
  const valid = checks.length === 0;
  return (
    <PageLayout>
      <PageTitle title="Keys" blurb="Stored in ~/.arise/.env. Values are write-only." />
      <EditorLayout
        heading="Add or update key"
        label="Key editor"
        className={`${sysWindow} flex flex-wrap items-start gap-3 p-4`}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) set.mutate();
        }}
        save={{ pending: set.isPending, disabled: !valid, saved: set.isSuccess && name === "" && value === "", failed: set.isError }}
        validation={{ inputs: [name, value], check: () => draftResult(checks, "Key name and value format checked.") }}
      >
        <div className="min-w-0 flex-[1_1_12rem]">
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabel}>Name</span>
            <input
              className={`${field} font-mono`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="GITHUB_TOKEN"
              autoComplete="off"
              aria-invalid={showNameError || undefined}
              aria-describedby={showNameError ? nameErrorId : undefined}
            />
          </label>
          <div id={nameErrorId} aria-live="polite" className={showNameError ? reason : undefined}>
            {showNameError && nameError}
          </div>
        </div>
        <label className="flex min-w-0 flex-[2_1_15rem] flex-col gap-1.5">
          <span className={fieldLabel}>Value</span>
          <input
            type="password"
            className={`${field} font-mono`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="new-password"
          />
        </label>
      </EditorLayout>
      <ProblemList problems={problems} />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
      {query.data?.length === 0 && <EmptyState title="No keys stored" />}
      {query.data && query.data.length > 0 && (
        <FilterBar
          query={text}
          onQuery={setText}
          label="Search keys"
          placeholder="Search key names…"
          shown={keys.length}
          total={query.data.length}
        />
      )}
      {query.data && query.data.length > 0 && keys.length === 0 && <EmptyState title="No matching keys" />}
      {keys.length > 0 && (
        <ul ref={paging.findRef} className={`${surface} m-0 flex list-none flex-col divide-y divide-line p-0`}>
          {paging.rows.map((k) => (
            <li key={k.name} {...paging.findProps(k)} data-nav-item={k.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <span className="min-w-0 flex-1 font-mono font-semibold wrap-anywhere max-sm:basis-full">{k.name}</span>
              <span className="font-mono text-sm text-muted">{k.redacted}</span>
              <span className="w-20 text-right font-mono text-xs text-dim max-sm:ml-auto">{String(k.length)} chars</span>
              <IconButton icon="delete" label="Delete" tone="danger" data-delete="" onClick={() => setRemoving(k.name)} />
            </li>
          ))}
        </ul>
      )}
      <Pager {...paging.pager} />
      </Reveal>
      <Presence show={removing !== null}>
        <ConfirmDialog
          title={`Delete ${removing}?`}
          confirmLabel="Delete"
          danger
          disabled={del.isPending}
          onConfirm={() => { if (removing !== null) del.mutate(removing); }}
          onCancel={() => setRemoving(null)}
        >
          <p className="text-md text-muted">
            The key is removed from ~/.arise/.env. Entries that refer to it will fail until it is set again.
          </p>
        </ConfirmDialog>
      </Presence>
    </PageLayout>
  );
}
