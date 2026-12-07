import { useEffect, useRef, useState } from "react";
import { type DesktopBridge, type DesktopSnapshot, desktopSnapshot } from "../../desktop-updater";
import { button, field, hint } from "../../ui";
import { DesktopReleaseReview } from "./DesktopReleaseReview";
import { UpgradeDetails } from "./UpgradeDetails";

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
  const [unexpectedError, setUnexpectedError] = useState("");
  const { snapshot, error, pending, busy, request } = useDesktopUpdater(bridge);
  const review = snapshot?.review;
  const submit = (operation: () => Promise<unknown>) => {
    setUnexpectedError("");
    request(operation).catch((cause: unknown) => setUnexpectedError(String(cause)));
  };
  return <section aria-label="Desktop upgrade" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Desktop updates <span className="font-mono text-xs text-muted">· Shell {snapshot?.shellVersion ?? "connecting"}</span></h3>
      <span role="status" className="border border-line-2 px-2 py-0.5 font-mono text-xs text-muted">{snapshot?.phase ?? "connecting"}</span>
    </div>
    {!snapshot && <p role="status" className={hint}>Validating native updater capability. Installation remains disabled.</p>}
    {snapshot?.blocker && <p className={hint}>{snapshot.blocker}</p>}
    {(error || unexpectedError || snapshot?.error) && <p role="alert" className="whitespace-pre-wrap wrap-anywhere text-bad">{error || unexpectedError || snapshot?.error}</p>}
    <label className="flex items-center gap-2 text-xs text-muted">
      <input type="checkbox" checked={candidate} disabled={pending || busy} onChange={(event) => setCandidate(event.target.checked)} />
      Opt in to an explicit prerelease
    </label>
    {candidate && <label className="grid gap-2">
      Prerelease tag
      <input type="text" className={field} value={tag} disabled={pending || busy} placeholder="v1.3.0-rc.1" onChange={(event) => setTag(event.target.value)} />
    </label>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={!snapshot?.canReview || pending || busy || (candidate && !tag)}
        onClick={() => submit(() => bridge.review(candidate ? tag : undefined))}>Check for updates</button>
      <button type="button" className={button} disabled={pending}
        onClick={() => submit(() => bridge.status())}>Refresh desktop status</button>
      {busy && <button type="button" className={button} disabled={pending}
        onClick={() => submit(() => bridge.cancel())}>Cancel desktop request</button>}
    </div>
    {snapshot && review && <DesktopReleaseReview key={review.id} {...{ snapshot, pending, busy, submit, bridge }} />}
    {snapshot?.phase === "current" && <p>No newer release is available for this shell.</p>}
    {snapshot?.phase === "downloaded" && <p role="status" className="text-xs text-muted">Signature and hash verified. The memory-only download is discarded on quit unless you install.</p>}
    {snapshot?.phase === "installing" && <p role="status">Pausing quests and awaiting running work. The shell will restart after a clean shutdown and offline backup. Cancel is available before shutdown.</p>}
    {snapshot?.phase === "committed" && <p role="status">Desktop upgrade verified after relaunch. Quests have resumed.</p>}
    {snapshot?.phase === "rolled-back" && <p role="status">Upgrade failed. The previous app and offline data backup were restored and verified; quests have resumed.</p>}
    {snapshot?.phase === "recovery-required" && <p role="alert">Commit outcome requires reconciliation. No automatic data rollback will occur after work may have resumed. Retained recovery files remain available.</p>}
    <UpgradeDetails title="Updater details" text={`${snapshot?.target ?? "unsupported installation"} Native requests never use the standalone daemon apply endpoint. Private-release credentials stay in the shell environment; the dashboard cannot read or set them. Previous app and offline data backup retained for recovery.`}>
      <p>Installation target: {snapshot?.target ?? "unsupported installation"}</p>
      <p>Installation retains the previous app and an offline data backup for recovery.</p>
      <p>Native requests never use the standalone daemon apply endpoint. Private-release credentials stay in the shell environment; the dashboard cannot read or set them.</p>
    </UpgradeDetails>
  </section>;
}
