import { useState } from "react";
import { useUpgradeCheck } from "../../use-upgrade-check";
import { ghostButton } from "../../ui";

export function UpgradeBanner() {
  const check = useUpgradeCheck("stable");
  const [dismissed, setDismissed] = useState<string>();
  const view = check.data;
  const target = view?.latest?.version;
  if (!target || target === dismissed || check.isError || view.stale || view.availability !== "available" || !view.updateAvailable)
    return null;
  return (
    <aside aria-label="Arise update" className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-2 text-sm">
      <span>Arise {target} is available.</span>
      <a href="#/settings">Review in Preferences</a>
      <button type="button" className={ghostButton} onClick={() => setDismissed(target)}>Dismiss</button>
    </aside>
  );
}
