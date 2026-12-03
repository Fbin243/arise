import type { Host } from "./opencode-client.js";
import { ClaudeRuntimeError, providerFailure } from "./claude-diagnostics.js";

export async function prepareClaude(worker: Host, warn: (message: string) => void): Promise<Host> {
  let endpoint = "/api/credential";
  try {
    const credentials = await worker.credential.list();
    if (!credentials.some((item) => item.integrationID === "claude-agent")) {
      endpoint = "/api/integration/claude-agent/connect/external";
      await connectClaude(worker, "Native account");
    }
    return worker;
  } catch (error) {
    await closeFailedClaude(worker, warn);
    throw new ClaudeRuntimeError(endpoint, error);
  }
}

export async function connectClaude(host: Host, label: string): Promise<void> {
  if (host.endpoint === undefined) {
    await host.integration.connect.external({ integrationID: "claude-agent", methodID: "claude-login", label });
    return;
  }
  const path = "/api/integration/claude-agent/connect/external";
  const response = await host.endpoint.request(`${host.endpoint.url}${path}`, {
    method: "POST",
    headers: { ...host.endpoint.headers, "content-type": "application/json" },
    body: JSON.stringify({ methodID: "claude-login", label }),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(providerFailure(path, { status: response.status }), { cause: { status: response.status } });
}

async function closeFailedClaude(worker: Host, warn: (message: string) => void): Promise<void> {
  try {
    await worker.close();
  } catch {
    warn("Isolated Claude runtime shutdown failed after preparation failed.");
  }
}

export async function validateClaude(create: () => Promise<Host>, warn: (message: string) => void): Promise<void> {
  let worker: Host | undefined;
  try {
    worker = await prepareClaude(await create(), warn);
  } catch (cause) {
    const message = providerFailure("/api/integration/claude-agent/connect/external", cause);
    warn(message);
    throw new ClaudeRuntimeError("/api/integration/claude-agent/connect/external", cause);
  }
  await worker.close();
}
