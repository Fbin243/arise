import type { api, CheckStatus } from "../api";
import { MessageDetails } from "./MessageDetails";

type Doctor = Awaited<ReturnType<typeof api.doctor>>;
const tones: Record<CheckStatus, string> = { ok: "text-ok", warn: "text-warn", fail: "text-bad" };

function Check({ check }: { check: Doctor["checks"][number] }) {
  return <li data-nav-item={check.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 text-xs sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
    <span className="min-w-0 font-medium wrap-anywhere">{check.label}</span>
    <div className="col-span-2 min-w-0 text-muted sm:col-span-1 sm:col-start-2 sm:row-start-1"><MessageDetails message={check.detail} managedScrollFocus /></div>
    <span className={`col-start-2 row-start-1 font-mono text-2xs uppercase sm:col-start-3 ${tones[check.status]}`}>{check.status}</span>
  </li>;
}

export function DoctorChecks({ doctor }: { doctor: Doctor }) {
  return <ul aria-label="All health checks" className="m-0 grid list-none gap-2 p-0">
    {doctor.checks.map((check) => <Check key={check.id} check={check} />)}
  </ul>;
}
