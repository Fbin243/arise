import { useState } from "react";
import type { DesktopBridge, DesktopSnapshot } from "../../desktop-updater";
import { button, hint, primaryButton } from "../../ui";
import { upgradeBytes } from "../../upgrade-format";
import { UpgradeDetails } from "./UpgradeDetails";

interface Props {
  snapshot: DesktopSnapshot;
  pending: boolean;
  busy: boolean;
  submit: (operation: () => Promise<unknown>) => void;
  bridge: DesktopBridge;
}

export function DesktopReleaseReview({ snapshot, pending, busy, submit, bridge }: Props) {
  const [confirmed, setConfirmed] = useState(false);
  const review = snapshot.review;
  if (!review) return null;
  const downloaded = snapshot.phase === "downloaded";
  return (
    <section aria-label="Verified desktop release" className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border border-line bg-bg-2 px-3 py-2.5">
        <div>
          <h4 className="font-display text-lg font-semibold">Verified release {review.version}</h4>
          <p className={hint}>Published: <time dateTime={review.publishedAt}>{new Date(review.publishedAt).toLocaleDateString()}</time></p>
        </div>
        <span className="font-mono text-xs text-muted">{upgradeBytes(review.package.size)}</span>
      </div>
      <UpgradeDetails title="Release notes" text={review.notes}>
        <pre tabIndex={0} aria-label="Release notes text" className="max-h-48 overflow-y-auto overscroll-contain whitespace-pre-wrap wrap-anywhere">{review.notes}</pre>
      </UpgradeDetails>
      <UpgradeDetails title="Verification details" text={`${review.publishedAt} ${review.package.buildId} ${review.package.sha256}`}>
        <p>Published: {review.publishedAt}</p>
        <p>Expected daemon build: {review.package.buildId}</p>
        <p>Package SHA-256: {review.package.sha256}</p>
        <p>Package size: {review.package.size.toLocaleString()} bytes</p>
      </UpgradeDetails>
      <div className="grid gap-1.5">
        <div className="flex justify-between gap-2 text-xs text-muted">
          <span>{downloaded ? "Signature and hash verified" : snapshot.phase}</span>
          <span className="font-mono">{upgradeBytes(snapshot.downloaded)} / {upgradeBytes(review.package.size)}</span>
        </div>
        <progress className="h-1.5 w-full accent-accent [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent" aria-label="Desktop download" value={snapshot.downloaded} max={review.package.size} />
      </div>
      <div className="sticky bottom-0 grid gap-2 border-t border-line bg-panel pt-3 pb-1">
        {snapshot.canInstall && <label className="flex items-start gap-2 text-xs text-muted">
          <input className="mt-0.5 shrink-0 accent-accent" type="checkbox" checked={confirmed} disabled={pending || busy}
            onChange={(event) => setConfirmed(event.target.checked)} />
          Pause new quests and wait for running work; preserve awaiting prompts, back up Arise data, then install and restart.
        </label>}
        <div className="flex flex-wrap gap-2">
          {!downloaded && <button type="button" className={primaryButton} disabled={!snapshot.canDownload || pending || busy}
            onClick={() => submit(() => bridge.download(review.id))}>Download verified desktop package</button>}
          <button type="button" className={downloaded ? primaryButton : button}
            disabled={!snapshot.canInstall || pending || busy || !downloaded || !confirmed}
            onClick={() => submit(() => bridge.install(review.id, confirmed))}>Install and restart</button>
        </div>
      </div>
    </section>
  );
}
