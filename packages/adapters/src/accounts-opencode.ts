import type { ProviderAuthPort as AccountsPort, LoginMethod, ModelEntry, ProviderEntry } from "@arise/sdk/ports";
import { connectService, type Host } from "./opencode-client.js";

function methodsOf(methods: readonly { type: string; id?: string; label?: string }[]): LoginMethod[] {
  const out: LoginMethod[] = [];
  for (const m of methods) {
    if (m.type === "key") out.push({ id: "key", kind: "key", label: m.label ?? "API key" });
    else if (m.type === "oauth" && m.id !== undefined) out.push({ id: m.id, kind: "oauth", label: m.label ?? m.id });
  }
  return out;
}

export async function createOpenCodeAccounts(existing?: Host): Promise<AccountsPort> {
  const host = existing ?? (await connectService());
  return {
    async models() {
      const res = await host.model.list({ types: ["chat"] });
      const unique = new Map<string, ModelEntry>();
      for (const m of res.data) {
        const ref = `${m.providerID}/${m.modelID}`;
        if (m.enabled && m.status !== "deprecated" && !unique.has(ref)) unique.set(ref, { ref, provider: m.providerID, name: m.name });
      }
      return [...unique.values()];
    },
    async providers() {
      const res = await host.integration.list();
      return res.data.map(
        (i): ProviderEntry => ({
          id: i.id,
          name: i.name,
          connected: i.connections.length > 0,
          methods: methodsOf(i.methods),
        }),
      );
    },
    async connectKey(provider, key) {
      await host.integration.connect.key({ integrationID: provider, key });
    },
    async startOauth(provider, methodId) {
      const res = await host.integration.oauth.connect({ integrationID: provider, methodID: methodId });
      return {
        attemptId: res.data.attemptID,
        url: res.data.url,
        instructions: res.data.instructions,
        needsCode: res.data.mode === "code",
      };
    },
    async oauthStatus(provider, attemptId) {
      const res = await host.integration.oauth.status({ integrationID: provider, attemptID: attemptId });
      const s = res.data;
      return s.status === "failed" ? { status: "failed", message: s.message } : { status: s.status };
    },
    async completeOauth(provider, attemptId, code) {
      await host.integration.oauth.complete({ integrationID: provider, attemptID: attemptId, code });
    },
  };
}
