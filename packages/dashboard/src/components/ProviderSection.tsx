import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { ProviderLogo } from "./ProviderLogo";
import { IconButton } from "./IconButton";

export function ProviderSection({ id, name, children, count, onAdd }: {
  id: string; name: string; children: ReactNode; count: number; onAdd?: () => void;
}) {
  return <section aria-label={`${name} profiles`} className="min-w-0 border-t border-line pt-3 first:border-t-0 first:pt-0">
    <div className="relative min-w-0">
    <details open className="motion-details group/provider">
      <summary className={`flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-sm text-sm outline-none focus-visible:ring-1 focus-visible:ring-accent [&::-webkit-details-marker]:hidden ${onAdd ? "pr-12" : ""}`}>
        <ProviderLogo id={id} name={name} compact />
        <span className="min-w-0 truncate font-medium">{name}</span>
        <span className="shrink-0 font-mono text-2xs text-muted" aria-label={`${count} profiles`}>{count}</span>
        <span className="flex-1" />
        <Icon name="down" className="shrink-0 transition-transform group-open/provider:rotate-180" />
      </summary>
      <div className="grid min-w-0 gap-3 pt-1">{children}</div>
    </details>
    {onAdd && <IconButton icon="plus" label={`Add ${name} profile`} className="absolute top-0 right-0" onClick={onAdd} />}
    </div>
  </section>;
}
