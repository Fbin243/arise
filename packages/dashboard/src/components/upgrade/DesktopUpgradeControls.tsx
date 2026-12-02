import { useEffect, useRef, useState } from "react";
import { type DesktopBridge, type DesktopSnapshot, desktopSnapshot } from "../../desktop-updater";
import { button, field, hint } from "../../ui";

function useDesktopUpdater(bridge: DesktopBridge) {
  const [snapshot, setSnapshot] = useState<DesktopSnapshot>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const busy = snapshot?.phase === "reviewing" || snapshot?.phase === "downloading";
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = desktopSnapshot(await bridge.status());
        if (!active) return;
        setSnapshot(next);
        if (next.phase === "reviewing" || next.phase === "downloading") timer = setTimeout(() => {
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
      <button type="button" className={button} disabled>Install and restart (recovery unavailable)</button>
    </section>}
    {snapshot?.phase === "current" && <p>No newer release is available for this shell.</p>}
    {snapshot?.phase === "downloaded" && <p role="status">Signature and hash verified. This memory-only download is not an installation or a rollback package.
      Installation, restart and automatic backup are unavailable. Quitting the shell discards the download.</p>}
    <p className={hint}>Native requests never use the standalone daemon apply endpoint. Private-release credentials stay in the shell environment; the dashboard cannot read or set them.</p>
  </section>;
}
