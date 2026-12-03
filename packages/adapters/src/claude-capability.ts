import type { Host } from "./opencode-client.js";

export const claudeConnectEndpoint = "/api/integration/{integrationID}/connect/external";

export async function checkClaudeConnection(host: Host): Promise<void> {
  const endpoint = host.endpoint;
  try {
    if (endpoint === undefined) throw new Error("Runtime endpoint unavailable");
    const response = await endpoint.request(`${endpoint.url}/openapi.json`, { headers: endpoint.headers });
    if (response.ok) {
      const spec: unknown = await response.json();
      if (supportsExternal(spec)) {
        const integration = await host.integration.get({ integrationID: "claude-agent" });
        if (integration.data.methods.some((method) => method.type === "external" && method.id === "claude-login")) return;
      }
    }
  } catch (cause) {
    throw new Error(incompatible, { cause });
  }
  throw new Error(incompatible);
}

const incompatible =
  "Claude login is unavailable: OpenCode 2.3.2 does not support POST /api/integration/claude-agent/connect/external with the claude-login external method. This runtime is incompatible with Claude external connections; use another provider.";

function supportsExternal(spec: unknown): boolean {
  if (typeof spec !== "object" || spec === null || !("paths" in spec)) return false;
  const paths = spec.paths;
  if (typeof paths !== "object" || paths === null || !(claudeConnectEndpoint in paths)) return false;
  const route: unknown = paths[claudeConnectEndpoint];
  return typeof route === "object" && route !== null && "post" in route;
}
