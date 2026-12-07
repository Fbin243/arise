import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { upgradeApi, type UpgradeOperation } from "../../upgrade-api";
import { appendProgress, cancellable, operationNotFound, progressText, reloadReady, type ProgressRecord } from "../../upgrade-model";
import { pollUpgrade } from "../../upgrade-poll";
import { button, hint } from "../../ui";
import { VERSION_KEY } from "../../use-version";
import { Pager, usePaging } from "../Pager";
import { UpgradeDetails } from "./UpgradeDetails";

export function ProgressHistory({ records }: { records: ProgressRecord[] }) {
  const paging = usePaging(records, "Upgrade progress", "", progressText);
  return (
    <div ref={paging.findRef}>
      <p className={hint}>Most recent 200 observed transitions. Snapshots summarize the journal; this is not a complete event history.</p>
      <ol>
        {paging.rows.map((record) => <li key={record.seq} {...paging.findProps(record)}>{progressText(record)}</li>)}
      </ol>
      <Pager {...paging.pager} />
    </div>
  );
}

function ProgressWarnings({ warnings }: { warnings: string[] }) {
  const paging = usePaging(warnings, "Upgrade warnings", "", (warning) => warning);
  return (
    <div ref={paging.findRef}>
      {paging.rows.map((warning, index) => <p key={`${String(index)}-${warning}`} {...paging.findProps(warning)}>{warning}</p>)}
      <Pager {...paging.pager} />
    </div>
  );
}

function useProgress(id: string) {
  const [operation, setOperation] = useState<UpgradeOperation>();
  const [records, setRecords] = useState<ProgressRecord[]>([]);
  const [status, setStatus] = useState("");
  const [missing, setMissing] = useState(false);
  const [resume, setResume] = useState(0);
  const checked = useRef(false);
  const client = useQueryClient();
  useEffect(() => pollUpgrade({
    id, read: upgradeApi.operation, status: setStatus,
    missing: () => setMissing(true),
    update: (next) => {
      setMissing(false);
      setOperation(next);
      setRecords((previous) => appendProgress(previous, { seq: next.seq, text: next.display }));
    },
  }), [id, resume]);
  useEffect(() => {
    if (!operation?.outcome || checked.current) return;
    checked.current = true;
    client.invalidateQueries().catch((error: unknown) => setStatus(String(error)));
  }, [operation, client]);
  return { operation, records, status, missing, markMissing: () => setMissing(true), resume: () => setResume((value) => value + 1) };
}

export function UpgradeProgress({ id, onDismiss }: { id: string; onDismiss: (id: string) => void }) {
  const { operation, records, status, missing, markMissing, resume } = useProgress(id);
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const client = useQueryClient();
  const verify = async (reload = false) => {
    try {
      const snapshot = await upgradeApi.operation(id);
      const identity = await api.version();
      client.setQueryData(VERSION_KEY, identity);
      const confirmed = snapshot.id === id && reloadReady(snapshot, identity);
      setReady(confirmed);
      setMessage(confirmed ? "Committed target version and build confirmed. You can reload the dashboard."
        : "The running daemon does not match a confirmed committed target version and build. Do not reload yet.");
      if (confirmed && reload) {
        onDismiss(id);
        location.reload();
      }
    } catch (error) {
      setReady(false);
      if (operationNotFound(error)) markMissing();
      setMessage(error instanceof Error ? error.message : "Could not verify the running build");
    }
  };
  const cancel = async () => {
    setCancelling(true);
    try {
      await upgradeApi.cancel(id);
      setMessage("Cancellation requested. Waiting for the operation result.");
      resume();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Cancellation failed");
    } finally {
      setCancelling(false);
    }
  };
  if (missing) return (
    <section aria-label="Upgrade progress" className="grid justify-items-start gap-2 py-2">
      <p role="status">Operation {id} is no longer recorded by the daemon. Its result could not be verified.</p>
      <button type="button" className={button} onClick={() => onDismiss(id)}>Acknowledge missing operation</button>
    </section>
  );
  return (
    <section aria-label="Upgrade progress" className="grid gap-2 py-2 text-sm">
      <h3 className="font-semibold">Upgrade progress: {operation?.display ?? "Connecting"}</h3>
      {status && <p role="status">{status}</p>}
      {message && <p role="status">{message}</p>}
      {operation?.error && <p role="alert">{operation.error.code}: {operation.error.message}</p>}
      {operation && <ProgressWarnings warnings={operation.warnings} />}
      {operation?.guidance && <p>{operation.guidance}</p>}
      <UpgradeDetails title="Operation history" text={`Operation ${id}\n${records.map(progressText).join("\n")}`}>
        <p className="break-all">Operation {id}</p>
        <ProgressHistory records={records} />
      </UpgradeDetails>
      <div className="flex flex-wrap gap-3">
        {operation && cancellable(operation) && <button type="button" className={button} disabled={cancelling} onClick={() => {
          cancel().catch((error: unknown) => setMessage(String(error)));
        }}>Cancel upgrade</button>}
        <button type="button" className={button} onClick={resume}>Resume monitoring</button>
        {operation?.outcome === "committed" && !ready && <button type="button" className={button} onClick={() => {
          verify().catch((error: unknown) => setMessage(String(error)));
        }}>Verify running build</button>}
        {ready && <button type="button" className={button} onClick={() => {
          verify(true).catch((error: unknown) => setMessage(String(error)));
        }}>Reload dashboard</button>}
        {(ready || operation?.outcome === "aborted" || operation?.outcome === "rolled-back") &&
          <button type="button" className={button} onClick={() => onDismiss(id)}>
            {ready ? "Dismiss verified upgrade" : "Acknowledge result"}
          </button>}
      </div>
      {ready && <p className={hint}>If browser storage is blocked, the saved operation may reappear after reload.</p>}
    </section>
  );
}
