import type { ConnectionAttempt, OauthStatus, ProviderConnect } from "@arise/sdk/ports";
import type { Host } from "./opencode-client.js";

export async function connectProvider(host: Host, provider: string, input: ProviderConnect): Promise<ConnectionAttempt | null> {
  const base = { integrationID: provider, methodID: input.methodId, label: input.label };
  switch (input.kind) {
    case "key":
      if (!input.key?.trim()) throw new Error("API key required");
      await host.integration.connect.key({ integrationID: provider, key: input.key, answer: input.answer, label: input.label });
      return null;
    case "external":
      await host.integration.connect.external({ ...base, answer: input.answer });
      return null;
    case "command": {
      const res = await host.integration.command.connect(base);
      return { kind: "command", attemptId: res.data.attemptID };
    }
    case "oauth": {
      const res = await host.integration.oauth.connect({ ...base, answer: input.answer });
      return {
        kind: "oauth",
        attemptId: res.data.attemptID,
        url: res.data.url,
        instructions: res.data.instructions,
        needsCode: res.data.mode === "code",
        paste: res.data.paste === true,
      };
    }
  }
}

export async function connectionStatus(host: Host, provider: string, attempt: ConnectionAttempt): Promise<OauthStatus> {
  const input = { integrationID: provider, attemptID: attempt.attemptId };
  const res = await (attempt.kind === "command" ? host.integration.command.status(input) : host.integration.oauth.status(input));
  const status = res.data;
  return { status: status.status, ...("message" in status && status.message ? { message: status.message } : {}) };
}

export async function cancelConnection(host: Host, provider: string, attempt: ConnectionAttempt): Promise<void> {
  const input = { integrationID: provider, attemptID: attempt.attemptId };
  if (attempt.kind === "command") await host.integration.command.cancel(input);
  else await host.integration.oauth.cancel(input);
}
