import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { dangerButton, field, primaryButton } from "../ui";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validKeyName(name: string): boolean {
  return NAME.test(name);
}

export function KeysPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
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
  const valid = validKeyName(name.trim()) && value !== "" && !value.includes("\n");
  return (
    <div className="flex flex-col gap-5">
      <PageTitle
        title="Keys"
        blurb="Environment values stored in ~/.arise/.env. Values are write-only: the daemon never returns them in full."
      />
      <form
        className="flex flex-wrap items-end gap-3 rounded-panel border border-line bg-panel p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) set.mutate();
        }}
      >
        <label className="flex min-w-48 flex-1 flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">Name</span>
          <input
            className={`${field} font-mono`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="GITHUB_TOKEN"
            autoComplete="off"
          />
        </label>
        <label className="flex min-w-60 flex-[2] flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">Value</span>
          <input
            type="password"
            className={`${field} font-mono`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        <button type="submit" className={primaryButton} disabled={!valid || set.isPending}>
          Set key
        </button>
      </form>
      <ProblemList problems={problems} />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={3} />}
      {query.data?.length === 0 && (
        <EmptyState title="No keys stored" hint="Add tokens such as GITHUB_TOKEN here. Registry entries refer to them by name." />
      )}
      {query.data && query.data.length > 0 && (
        <ul className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-panel border border-line bg-panel p-0">
          {query.data.map((k) => (
            <li key={k.name} className="flex items-center gap-4 px-4 py-3">
              <span className="min-w-0 flex-1 truncate font-mono font-semibold">{k.name}</span>
              <span className="font-mono text-sm text-muted">{k.redacted}</span>
              <span className="w-20 text-right text-xs text-dim">{String(k.length)} chars</span>
              <button type="button" className={dangerButton} onClick={() => setRemoving(k.name)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={`Delete ${removing}?`}
          confirmLabel="Delete"
          danger
          disabled={del.isPending}
          onConfirm={() => del.mutate(removing)}
          onCancel={() => setRemoving(null)}
        >
          <p className="text-md text-muted">
            The key is removed from ~/.arise/.env. Entries that refer to it will fail until it is set again.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
