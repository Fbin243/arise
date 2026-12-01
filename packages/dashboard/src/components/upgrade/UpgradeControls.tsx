import { useEffect, useRef, useState } from "react";
import { ApiError } from "@arise/client";
import { useVersion } from "../../use-version";
import { useUpgradeCheck } from "../../use-upgrade-check";
import { upgradeApi, type UpgradeChannel, type UpgradeInspection } from "../../upgrade-api";
import { checkText, confirmable } from "../../upgrade-model";
import { onOperationChange, operationId, saveOperation } from "../../upgrade-storage";
import { button, field, hint } from "../../ui";
import { UpgradeReview } from "./UpgradeReview";
import { UpgradeProgress } from "./UpgradeProgress";

function useUpgradeActions(channel: UpgradeChannel) {
  const [review, setReview] = useState<UpgradeInspection>();
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState("");
  const [id, setId] = useState(operationId);
  const lock = useRef(false);
  const key = useRef(crypto.randomUUID());
  useEffect(() => onOperationChange(setId), []);
  const inspect = async () => {
    if (lock.current || recovery) return;
    lock.current = true;
    setPending(true);
    setReview(undefined);
    setError("");
    try {
      const next = await upgradeApi.inspect(channel);
      key.current = crypto.randomUUID();
      setReview(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Inspection failed");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  const confirm = async () => {
    if (lock.current || !review || (!recovery && !confirmable(review, Date.now())) || review.token === null) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const result = await upgradeApi.apply({ inspectionToken: review.token, confirm: review.digest, idempotencyKey: key.current });
      setError(saveOperation(result.operationId) ?? "");
      setId(result.operationId);
      setReview(undefined);
      setRecovery(false);
    } catch (cause) {
      setRecovery(!(cause instanceof ApiError));
      setError(cause instanceof Error ? cause.message : "Apply response unknown. Recover with the same confirmation.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return { review, pending, recovery, error, id, inspect, confirm };
}

function ManualUpgrade() {
  const { identity } = useVersion();
  const installation = identity?.installation;
  if (!installation) return <p>Installation capability unavailable. Reconnect to the daemon before upgrading.</p>;
  if (installation.canApply) return null;
  return (
    <section aria-label="Manual upgrade" className="grid gap-2 py-3">
      <h3 className="font-semibold">{installation.manual?.title ?? "Upgrade manually"}</h3>
      <p>{installation.reason}</p>
      <p className="break-all">Daemon installation: {installation.kind} · {installation.destination ?? "Unknown destination"}</p>
      {installation.manual && <ol>{installation.manual.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
      {installation.manual && <p className={hint}>Documentation: {installation.manual.doc}</p>}
      <p className={hint}>Only this daemon installation is affected. The desktop shell and a CLI on another machine are not upgraded.</p>
    </section>
  );
}

export function UpgradeControls() {
  const [channel, setChannel] = useState<UpgradeChannel>("stable");
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState("");
  const { identity } = useVersion();
  const check = useUpgradeCheck(channel);
  const actions = useUpgradeActions(channel);
  const show = () => {
    setOpened(true);
    if (identity?.installation.canApply) actions.inspect().catch((cause: unknown) => setError(String(cause)));
  };
  return (
    <div className="grid gap-3 py-3">
      <label className="grid justify-items-start gap-2">
        Release channel
        <select className={field} value={channel} disabled={actions.pending || actions.recovery}
          onChange={(event) => { setOpened(false); setChannel(event.target.value === "prerelease" ? "prerelease" : "stable"); }}>
          <option value="stable">Stable</option>
          <option value="prerelease">Prerelease (RC opt-in)</option>
        </select>
      </label>
      <p role="status">{checkText(check.data)}</p>
      {check.data?.checkedAt && <p className={hint}>Last checked: {new Date(check.data.checkedAt).toLocaleString()}{check.data.throttled ? " · Rate limited" : ""}</p>}
      {check.data?.latest && <a href={check.data.latest.notesUrl} target="_blank" rel="noreferrer">Release notes: {check.data.latest.version}</a>}
      {(error || check.error || actions.error) && <p role="alert">{error || actions.error || check.error?.message}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={button} disabled={check.isFetching} onClick={() => {
          setError("");
          check.refresh().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Check failed"));
        }}>Check for updates</button>
        <button type="button" className={button} disabled={actions.pending || actions.recovery} onClick={show}>Upgrade</button>
      </div>
      {opened && <ManualUpgrade />}
      {actions.recovery && <div role="status">
        <p>Apply response unknown. Keep this page open; do not start another upgrade.</p>
        <button type="button" className={button} disabled={actions.pending} onClick={() => {
          actions.confirm().catch((cause: unknown) => setError(String(cause)));
        }}>Recover submitted upgrade</button>
      </div>}
      {opened && actions.review && !actions.recovery && <UpgradeReview review={actions.review} pending={actions.pending} onConfirm={() => {
        actions.confirm().catch((cause: unknown) => setError(String(cause)));
      }} />}
      {actions.id && <UpgradeProgress key={actions.id} id={actions.id} />}
    </div>
  );
}
