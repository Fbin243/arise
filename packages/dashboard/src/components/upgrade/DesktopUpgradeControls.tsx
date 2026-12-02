import { useEffect, useRef, useState } from "react";
import { type DesktopBridge, type DesktopSnapshot, desktopSnapshot } from "../../desktop-updater";
import { button, field, hint } from "../../ui";

function useDesktopUpdater(bridge: DesktopBridge) {
  const [snapshot, setSnapshot] = useState<DesktopSnapshot>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const busy = snapshot?.phase === "reviewing" || snapshot?.phase === "downloading" || snapshot?.phase === "installing";
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = desktopSnapshot(await bridge.status());
        if (!active) return;
        setSnapshot(next);
        if (next.phase === "reviewing" || next.phase === "downloading" || next.phase === "installing") timer = setTimeout(() => {
          poll().catch((cause: unknown) => { if (active) setError(String(cause)); });
        }, 500);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Native updater unavailable");
      }
    };
    poll().catch((cause: unknown) => setError(String(cause)));
    return () => { active = false; clearTimeout(timer); };
  }, [bridge, busy]);
  const request = async (operation: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      setSnapshot(desktopSnapshot(await operation()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Native updater request failed");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return { snapshot, error, pending, busy, request };
}

export function DesktopUpgradeControls({ bridge }: { bridge: DesktopBridge }) {
  const [candidate, setCandidate] = useState(false);
  const [tag, setTag] = useState("");
  const [confirmedReview, setConfirmedReview] = useState<string>();
  const [unexpectedError, setUnexpectedError] = useState("");
  const { snapshot, error, pending, busy, request } = useDesktopUpdater(bridge);
  const review = snapshot?.review;
  const submit = (operation: () => Promise<unknown>) => {
    setUnexpectedError("");
    request(operation).catch((cause: unknown) => setUnexpectedError(String(cause)));
  };
  return <section aria-label="Desktop upgrade" className="grid gap-3 py-3">
    <h3 className="font-semibold">Desktop updates</h3>
    <p role="status">Shell {snapshot?.shellVersion ?? "connecting"} · {snapshot?.target ?? "unsupported installation"} · {snapshot?.phase ?? "connecting"}</p>
    <p>{snapshot?.blocker ?? "Validating native updater capability. Installation remains disabled."}</p>
    {(error || unexpectedError || snapshot?.error) && <p role="alert">{error || unexpectedError || snapshot?.error}</p>}
    <label className="flex gap-2">
      <input type="checkbox" checked={candidate} disabled={pending || busy} onChange={(event) => setCandidate(event.target.checked)} />
      Opt in to an explicit prerelease
    </label>
    {candidate && <label className="grid gap-2">
      Prerelease tag
      <input type="text" className={field} value={tag} disabled={pending || busy} placeholder="v1.3.0-rc.1" onChange={(event) => setTag(event.target.value)} />
    </label>}
    <div className="flex flex-wrap gap-3">
      <button type="button" className={button} disabled={!snapshot?.canReview || pending || busy || (candidate && !tag)}
        onClick={() => submit(() => bridge.review(candidate ? tag : undefined))}>Check for updates</button>
      <button type="button" className={button} disabled={pending}
        onClick={() => submit(() => bridge.status())}>Refresh desktop status</button>
      {busy && <button type="button" className={button} disabled={pending}
        onClick={() => submit(() => bridge.cancel())}>Cancel desktop request</button>}
    </div>
    {review && <section aria-label="Verified desktop release" className="grid gap-2">
      <h4 className="font-semibold">Verified release {review.version}</h4>
      <p>Published: {review.publishedAt} · {review.package.size.toLocaleString()} bytes</p>
      <pre className="whitespace-pre-wrap break-words">{review.notes}</pre>
      <p className={`${hint} break-all`}>Expected daemon build: {review.package.buildId}</p>
      <p className={`${hint} break-all`}>Package SHA-256: {review.package.sha256}</p>
      <progress aria-label="Desktop download" value={snapshot?.downloaded ?? 0} max={review.package.size} />
      <p>{snapshot?.downloaded.toLocaleString()} / {review.package.size.toLocaleString()} bytes</p>
      <button type="button" className={button}
        disabled={!snapshot?.canDownload || pending || busy || snapshot.phase === "downloaded"}
        onClick={() => submit(() => bridge.download(review.id))}>Download verified desktop package</button>
      {snapshot?.canInstall && <label className="flex gap-2">
        <input type="checkbox" checked={confirmedReview === review.id} disabled={pending || busy}
          onChange={(event) => setConfirmedReview(event.target.checked ? review.id : undefined)} />
        Pause new quests and wait for running work; preserve awaiting prompts, back up ARISE_HOME, then install and restart.
      </label>}
      <button type="button" className={button}
        disabled={!snapshot?.canInstall || pending || busy || snapshot.phase !== "downloaded" || confirmedReview !== review.id}
        onClick={() => submit(() => bridge.install(review.id, confirmedReview === review.id))}>Install and restart</button>
    </section>}
    {snapshot?.phase === "current" && <p>No newer release is available for this shell.</p>}
    {snapshot?.phase === "downloaded" && <p role="status">Signature and hash verified. The memory-only download is discarded on quit unless you install.
      Installation retains the previous app and an offline data backup for recovery.</p>}
    {snapshot?.phase === "installing" && <p role="status">Pausing quests and awaiting running work. The shell will restart after a clean shutdown and offline backup. Cancel is available before shutdown.</p>}
    {snapshot?.phase === "committed" && <p role="status">Desktop upgrade verified after relaunch. Quests have resumed.</p>}
    {snapshot?.phase === "rolled-back" && <p role="status">Upgrade failed. The previous app and offline data backup were restored and verified; quests have resumed.</p>}
    {snapshot?.phase === "recovery-required" && <p role="alert">Commit outcome requires reconciliation. No automatic data rollback will occur after work may have resumed. Retained recovery files remain available.</p>}
    <p className={hint}>Native requests never use the standalone daemon apply endpoint. Private-release credentials stay in the shell environment; the dashboard cannot read or set them.</p>
  </section>;
}
