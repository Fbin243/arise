import { useState } from "react";

export function ProviderLogo({ id, name, compact = false }: { id: string; name: string; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center text-accent ${compact ? "size-6" : "size-11 border border-line-2 bg-panel-2"}`}>
      {failed ? <span className={`font-display font-semibold ${compact ? "text-2xs" : "text-lg"}`}>{name.slice(0, 2).toUpperCase()}</span> : (
        <img src={`https://raw.githubusercontent.com/anomalyco/models.dev/dev/providers/${encodeURIComponent(id)}/logo.svg`} alt="" className={`${compact ? "size-4" : "size-7"} invert`}
          loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      )}
    </span>
  );
}
