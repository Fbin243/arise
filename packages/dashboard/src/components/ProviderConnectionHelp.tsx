import type { Provider } from "../api";
import { connectionHelp } from "../provider-connections";
import { ExternalLink } from "./ExternalLink";
import { ActionLabel } from "./Icon";

export function ProviderConnectionHelp({ provider, method }: { provider: string; method: Provider["methods"][number] }) {
  const help = connectionHelp(provider, method);
  if (!help) return null;
  return <section aria-label="Connection requirements" className="grid gap-2 border border-line bg-panel p-3 text-md">
    <h4 className="font-medium">{help.title}</h4>
    <p className="text-muted">{help.description}</p>
    {help.command && <pre className="overflow-x-auto bg-bg p-3 font-mono text-xs">{help.command}</pre>}
    <ExternalLink href={help.url}><ActionLabel icon="external" label="Official setup instructions" showLabel /></ExternalLink>
  </section>;
}
