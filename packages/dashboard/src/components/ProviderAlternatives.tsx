import type { Provider } from "../api";
import { ExternalLink } from "./ExternalLink";

export function ProviderAlternatives({ provider }: { provider: Provider }) {
  if (provider.id !== "anthropic" && provider.id !== "azure") return null;
  const native = provider.methods.some((method) => method.kind === "external" && method.id === "claude-login");
  return <section aria-label="Connection requirements" className="grid gap-3 border border-line bg-panel p-3">
    <h4 className="font-medium">Connection requirements</h4>
    {provider.id === "anthropic" && <p className="text-xs text-muted">
      All available Anthropic methods are listed together above. API credentials and Claude Code login still use their own runtime integration. This runtime does not offer direct Claude subscription OAuth for the Anthropic API.
      {" "}<ExternalLink href="https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use">Official authentication guidance</ExternalLink>
    </p>}
    {provider.id === "azure" && <p className="text-xs text-muted">
      Microsoft Entra ID (Azure CLI) is offered by the runtime only when Azure CLI is installed on the daemon host. Run az login first, then refresh the methods. Installing a CLI may require restarting the desktop app to update its PATH.
      {" "}<ExternalLink href="https://learn.microsoft.com/en-us/cli/azure/authenticate-azure-cli">Azure sign-in instructions</ExternalLink>
    </p>}
    {provider.id === "anthropic" && !native && <p className="text-xs text-muted">
      The runtime does not currently report the Claude Agent integration. No unsupported sign-in option has been added.
    </p>}
  </section>;
}
