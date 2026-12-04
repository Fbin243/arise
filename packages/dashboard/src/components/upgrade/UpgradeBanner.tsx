import type { UpgradeActions } from "../../use-upgrade-actions";
import { button } from "../../ui";
import { ScopeAlert } from "./DaemonVersionButton";
import { UpgradeProgress } from "./UpgradeProgress";

export function UpgradeBanner({ actions }: { actions: UpgradeActions }) {
  if (actions.id === null && !actions.recovery) {
    return actions.cleanupWarning ? <p className="px-6 py-2 text-sm" role="alert">{actions.cleanupWarning}</p> : null;
  }
  return (
    <aside aria-label="Arise upgrade operation" className="border-b border-line bg-bg-2 px-6 py-2 text-sm max-md:px-3.5">
      {actions.error && <p role="alert">{actions.error}</p>}
      {actions.recovery && actions.blocked && <ScopeAlert />}
      {actions.recovery && <div className="grid justify-items-start gap-2 py-2">
        <p role="status">Apply response unknown. Keep this page open; do not start another upgrade.</p>
        <button type="button" className={button} disabled={actions.pending || actions.blocked} onClick={actions.confirm}>Recover submitted upgrade</button>
      </div>}
      {actions.id !== null && <UpgradeProgress key={actions.id} id={actions.id} onDismiss={actions.dismiss} />}
    </aside>
  );
}
