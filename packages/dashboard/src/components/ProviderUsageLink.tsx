import { providerUsageLink } from "../provider-usage-links";
import { ExternalLink } from "./ExternalLink";
import { Icon } from "./Icon";

export function ProviderUsageLink({ provider, method }: { provider: string; method: string }) {
  const href = providerUsageLink(provider, method);
  if (!href) return <span className="text-2xs text-dim">No official usage page configured for this provider.</span>;
  return <ExternalLink href={href} className="inline-flex items-center gap-1.5 text-xs text-accent">
    <Icon name="external" />Official usage page
  </ExternalLink>;
}
