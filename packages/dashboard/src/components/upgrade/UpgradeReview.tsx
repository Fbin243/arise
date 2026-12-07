import type { UpgradeInspection } from "../../upgrade-api";
import { hint, primaryButton } from "../../ui";
import { upgradeBytes } from "../../upgrade-format";
import { confirmable } from "../../upgrade-model";
import { Pager, usePaging } from "../Pager";
import { UpgradeDetails } from "./UpgradeDetails";

function ReviewIssues({ review }: { review: UpgradeInspection }) {
  const issues = [...review.blockers, ...review.warnings];
  const paging = usePaging(issues, "Upgrade findings", review.digest, (issue) => `${issue.code} ${issue.message}`);
  return (
    <div ref={paging.findRef} className={issues.length ? "space-y-1.5 border-l-2 border-warn pl-3 text-xs" : "hidden"}>
      <p>{review.packs.blockers} pack blockers · {review.packs.warnings} pack warnings</p>
      <ul tabIndex={0} aria-label="Upgrade findings" className="max-h-40 space-y-1 overflow-y-auto overscroll-contain wrap-anywhere">
        {paging.rows.map((issue, index) => (
          <li key={`${issue.code}-${String(index)}`} {...paging.findProps(issue)}>{issue.code}: {issue.message}</li>
        ))}
      </ul>
      <Pager {...paging.pager} />
    </div>
  );
}

export function UpgradeReview({ review, pending, blocked = false, onConfirm }: {
  review: UpgradeInspection;
  pending: boolean;
  blocked?: boolean;
  onConfirm: () => void;
}) {
  return (
    <section aria-label="Upgrade review" className="grid min-w-0 gap-3 border-t border-line pt-3 text-sm">
      <h3 className="font-semibold">Review daemon upgrade</h3>
      <div className="border border-line bg-bg-2 px-3 py-2">
        <p className="font-display text-lg font-semibold">{review.current.version} → {review.target?.version ?? "No valid target"}</p>
        <p className="text-xs text-muted">{review.channel} · {review.verification.signed ? "Signed manifest verified" : "Release signature not verified"}</p>
      </div>
      <p className="text-xs text-warn">This affects all projects. Save unsaved drafts before confirming. The daemon stops after draining active work.</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div><dt className="text-muted">Active work</dt><dd>{review.drain.active.running} running · {review.drain.active.queued} queued · {review.drain.active.jobs} jobs</dd></div>
        <div><dt className="text-muted">Backup estimate</dt><dd className="font-mono">{upgradeBytes(review.backup.estimateBytes)} · {upgradeBytes(review.backup.freeBytes)} free</dd></div>
      </dl>
      <ReviewIssues review={review} />
      <UpgradeDetails title="Backup and recovery details" text={`${review.backup.scope} ${review.backup.retention} ${review.rollback} ${review.drain.note} ${review.current.destination ?? "Unknown"} ${review.verification.keyId ?? "unknown key"}`}>
        <p>Backup: {review.backup.scope}</p>
        <p>Retention: {review.backup.retention}</p>
        <p>{review.rollback}</p>
        <p>Downtime: {review.drain.note} Deadline: {Math.round(review.drain.deadlineMs / 60_000)} minutes.</p>
        <p>Destination: {review.current.destination ?? "Unknown"}</p>
        <p>Signing key: {review.verification.keyId ?? "unknown key"}</p>
      </UpgradeDetails>
      {review.noop && <p>Already running the requested version. No upgrade is needed.</p>}
      <div className="sticky bottom-0 grid gap-2 border-t border-line bg-panel pt-3 pb-1">
        <p className={hint}>Confirmation expires; if rejected or expired, obtain a new review. No packs are updated automatically.</p>
        <button type="button" className={`${primaryButton} justify-self-start`}
          disabled={blocked || pending || !confirmable(review, Date.now())} onClick={onConfirm}>
          {pending ? "Submitting…" : "Confirm upgrade"}
        </button>
      </div>
    </section>
  );
}
