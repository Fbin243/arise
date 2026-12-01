import type { UpgradeInspection } from "../../upgrade-api";
import { button, hint } from "../../ui";
import { confirmable } from "../../upgrade-model";
import { Pager, usePaging } from "../Pager";

function ReviewIssues({ review }: { review: UpgradeInspection }) {
  const issues = [...review.blockers, ...review.warnings];
  const paging = usePaging(issues, "Upgrade findings", review.digest, (issue) => `${issue.code} ${issue.message}`);
  return (
    <div ref={paging.findRef}>
      <p>{review.packs.blockers} pack blockers · {review.packs.warnings} pack warnings</p>
      <ul>
        {paging.rows.map((issue, index) => (
          <li key={`${issue.code}-${String(index)}`} {...paging.findProps(issue)}>{issue.code}: {issue.message}</li>
        ))}
      </ul>
      <Pager {...paging.pager} />
    </div>
  );
}

export function UpgradeReview({ review, pending, recovery = false, onConfirm }: {
  review: UpgradeInspection;
  pending: boolean;
  recovery?: boolean;
  onConfirm: () => void;
}) {
  return (
    <section aria-label="Upgrade review" className="grid gap-3 border-t border-line py-4 text-md">
      <h3 className="font-semibold">Review daemon upgrade</h3>
      <p>This affects the entire daemon, across all projects. Save unsaved drafts before confirming.</p>
      <p>{review.current.version} → {review.target?.version ?? "No valid target"} · {review.channel}</p>
      <p className="break-all">Destination: {review.current.destination ?? "Unknown"}</p>
      <p>Security: {review.verification.signed ? `Signed manifest verified (${review.verification.keyId ?? "unknown key"})` : "Release signature not verified"}</p>
      <p>Downtime: the daemon stops after draining. {review.drain.note} Deadline: {Math.round(review.drain.deadlineMs / 60_000)} minutes.</p>
      <p>Active: {review.drain.active.running} running · {review.drain.active.queued} queued · {review.drain.active.jobs} jobs</p>
      <p>Backup: {review.backup.scope}</p>
      <p>Estimate: {review.backup.estimateBytes.toLocaleString()} bytes · Free: {review.backup.freeBytes?.toLocaleString() ?? "Unknown"} bytes</p>
      <p>Retention: {review.backup.retention}</p>
      <p>{review.rollback}</p>
      <ReviewIssues review={review} />
      {review.noop && <p>Already running the requested version. No upgrade is needed.</p>}
      <p className={hint}>Confirmation expires; if rejected or expired, obtain a new review. No packs are updated automatically.</p>
      <button type="button" className={`${button} justify-self-start`}
        disabled={pending || (!recovery && !confirmable(review, Date.now()))} onClick={onConfirm}>
        {pending ? "Submitting…" : "Confirm upgrade"}
      </button>
    </section>
  );
}
