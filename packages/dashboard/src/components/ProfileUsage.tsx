import type { ProviderProfile } from "../api";
import { useEffect, useState } from "react";
import { chip, chipOk } from "../ui";
import { resetCountdown } from "../usage-time";
import { Swap } from "./Motion";

export function ProfileUsage({ usage }: { usage: ProviderProfile["usage"] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
        <span className={usage.status === "available" ? chipOk : chip}>
          <Swap value={usage.status === "unavailable" ? "Quota unavailable" : usage.status} />
        </span>
        {usage.plan && <span>Plan · {usage.plan}</span>}
        {usage.resetCredits !== undefined && <span>Available usage resets · {usage.resetCredits}</span>}
        <span className="ml-auto text-dim">Checked {new Date(usage.checkedAt).toLocaleTimeString()}</span>
      </div>
      {usage.windows.map((window) => <div key={`${window.scope ?? ""}:${window.name}`} className="grid gap-0.5">
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted">
          <span>{window.scope && `${window.scope} · `}{window.name}</span>
          <span className="font-mono">{window.usedPercent}% used · {Math.round((100 - window.usedPercent) * 100) / 100}% left</span>
        </div>
        <div role="meter" aria-label={`${window.name} quota used`} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={window.usedPercent} aria-valuetext={`${window.usedPercent}% used`}
          className="h-1.5 w-full overflow-hidden bg-accent/15">
          <span aria-hidden="true" style={{ transform: `scaleX(${Math.max(0, Math.min(100, window.usedPercent)) / 100})` }} className="motion-bar block h-full w-full bg-accent" />
        </div>
        {window.resetsAt === undefined ? <span className="text-2xs text-dim">Reset time not reported</span> :
          <div className="flex flex-wrap justify-between gap-1 text-2xs text-dim">
            <span>{resetCountdown(window.resetsAt, now)}</span>
            <time dateTime={new Date(window.resetsAt).toISOString()}>{new Date(window.resetsAt).toLocaleString(undefined, {
              weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
            })}</time>
          </div>}
      </div>)}
      {usage.message && <p className="text-2xs text-muted">{usage.message}</p>}
    </div>
  );
}
