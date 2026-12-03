import { OpenCode } from "@opencode/client";
import type { Host } from "./opencode-client.js";

export async function connectClaudeExternal(host: Host, label: string): Promise<void> {
  const endpoint = host.endpoint;
  if (endpoint === undefined) {
    await host.integration.connect.external({ integrationID: "claude-agent", methodID: "claude-login", label });
    return;
  }
  let status: number | undefined;
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const response = await endpoint.request(input, init);
      status = response.status;
      return response;
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: endpoint.headers, fetch: request });
  try {
    await client.integration.connect.external({ integrationID: "claude-agent", methodID: "claude-login", label });
  } catch (error) {
    if (error instanceof Error && status !== undefined) Object.assign(error, { status });
    throw error;
  }
}
