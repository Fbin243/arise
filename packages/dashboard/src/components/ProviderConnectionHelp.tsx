import type { Provider } from "../api";
import { connectionHelp } from "../provider-connections";
import { ExternalLink } from "./ExternalLink";
import { ActionLabel } from "./Icon";
import { CodeBlock } from "./LogBlock";
import { shellBlock } from "../log-format";

export function ProviderConnectionHelp({ provider, method }: { provider: string; method: Provider["methods"][number] }) {
  const help = connectionHelp(provider, method);
  if (!help) return null;
  return <section aria-label="Connection requirements" className="grid gap-2 border border-line bg-panel p-3 text-md">
    <h4 className="font-medium">{help.title}</h4>
    <p className="text-muted">{help.description}</p>
    {help.command && <CodeBlock block={shellBlock(help.command)} className="m-0 bg-bg p-3 text-xs" />}
    <ExternalLink href={help.url}><ActionLabel icon="external" label="Official setup instructions" showLabel /></ExternalLink>
  </section>;
}
