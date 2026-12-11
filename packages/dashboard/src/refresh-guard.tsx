import { createContext, type ReactNode, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { hashKey, keepPreviousData, type UseQueryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { RefreshGuard } from "./refresh-guard-state";
import { shouldRefetchOnMount } from "./live-scheduler";
import { button, hint } from "./ui";

const GuardContext = createContext<RefreshGuard | null>(null);

function isEditable(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-refresh-editor]") !== null &&
    !target.matches(":disabled, [readonly]") &&
    target.matches("textarea, input, select, [contenteditable=true], [role=combobox], [aria-haspopup=listbox]");
}

function ReloadAction({ guard }: { guard: RefreshGuard }) {
  useSyncExternalStore(guard.subscribe, guard.snapshot);
  const [confirm, setConfirm] = useState(false);
  if (guard.reloadRequired) {
    return (
      <div className="flex items-center gap-2" role="status">
        <button type="button" className={button} disabled={guard.saving} onClick={() => {
          if (guard.dirty) setConfirm(true);
          else guard.reload(false);
        }}>Reload from disk</button>
        {confirm && <ConfirmDialog title="Discard unsaved changes?" confirmLabel="Discard and reload" danger disabled={guard.saving}
          onCancel={() => setConfirm(false)} onConfirm={() => {
            setConfirm(false);
            guard.reload(true);
          }} />}
      </div>
    );
  }
  if (!guard.pending || !guard.dirty) return null;
  return <p className={hint} role="status">Updated elsewhere. Newer data loads when you save or discard your changes.</p>;
}

export function RefreshBoundary({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [guard] = useState(() => new RefreshGuard(client));
  return (
    <GuardContext.Provider value={guard}>
      <div className="contents" onFocusCapture={(event) => guard.focus(isEditable(event.target))}
        onBlurCapture={(event) => guard.focus(isEditable(event.relatedTarget))}>
        <ReloadAction guard={guard} />
        {children}
      </div>
    </GuardContext.Provider>
  );
}

export function useProtectDraft(dirty: boolean, saving: boolean, discard: () => void, reloadRequired = false): void {
  const guard = useContext(GuardContext);
  const [id] = useState(() => Symbol());
  const reset = useRef(discard);
  useLayoutEffect(() => { reset.current = discard; });
  useLayoutEffect(() => {
    guard?.edit(id, { dirty, saving, discard: () => reset.current(), reloadRequired });
  }, [guard, id, dirty, saving, reloadRequired]);
  useLayoutEffect(() => () => guard?.edit(id, null), [guard, id]);
}

export function useLiveQuery<T>(options: UseQueryOptions<T>) {
  const client = useQueryClient();
  const guard = useContext(GuardContext);
  const hash = hashKey(options.queryKey);
  const result = useQuery({
    ...options,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: (query) => !guard?.protects && shouldRefetchOnMount(client, query.queryHash),
  });
  useLayoutEffect(() => {
    const query = client.getQueryCache().get(hash);
    return query === undefined ? undefined : guard?.attach(query);
  }, [client, guard, hash]);
  return result;
}
