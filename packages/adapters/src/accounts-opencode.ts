import type { ProviderAuthPort as AccountsPort, LoginMethod, ModelEntry, ProviderEntry } from "@arise/sdk/ports";
import type { Host } from "./opencode-client.js";
import { providerProfiles } from "./provider-profiles.js";
import { ProviderAuthFlow } from "./provider-auth-flow.js";

type Integration = Awaited<ReturnType<Host["integration"]["list"]>>["data"][number];

function methodsOf(methods: Integration["methods"]): LoginMethod[] {
  return methods.map((m): LoginMethod => {
    if (m.type === "env") return { id: "env", kind: m.type, label: "Environment variables", names: m.names };
    if (m.type === "command") return { id: m.id, kind: m.type, label: m.label, command: m.command };
    return { id: m.type === "key" ? "key" : m.id, kind: m.type, label: m.label ?? "API key", ...(m.form ? { form: m.form } : {}) };
  });
}

function isConnected(connections: Integration["connections"]): boolean {
  return connections.some((connection) => connection.status?.status !== "needs_auth");
}

function modelEntry(model: Awaited<ReturnType<Host["model"]["list"]>>["data"][number]): ModelEntry {
  return {
    ref: `${model.providerID}/${model.modelID}`,
    provider: model.providerID,
    name: model.name,
    ...(model.variants ? { variants: [...new Set(model.variants.map((variant) => variant.id))] } : {}),
    ...(model.cost ? { prices: model.cost } : {}),
  };
}

export function createOpenCodeAccounts(host: Host): AccountsPort {
  const flow = new ProviderAuthFlow(host);
  const listModels: NonNullable<AccountsPort["listModels"]> = async () => {
    const res = host.listModels ? await host.listModels() : { ...(await host.model.list({ types: ["chat"] })), errors: [] };
    const unique = new Map<string, ModelEntry>();
    for (const m of res.data) {
      const ref = `${m.providerID}/${m.modelID}`;
      if (m.enabled && m.status !== "deprecated" && !unique.has(ref)) {
        unique.set(ref, modelEntry(m));
      }
    }
    return { available: [...unique.values()], errors: res.errors };
  };
  return {
    models: async () => (await listModels()).available,
    listModels,
    async providers() {
      const res = await host.integration.list();
      return res.data.map(
        (i): ProviderEntry => ({
          id: i.id,
          name: i.name,
          connected: isConnected(i.connections),
          methods: methodsOf(i.methods).flatMap((method): LoginMethod[] => {
            if (i.id !== "claude-agent" || method.id !== "claude-login" || !host.claudeLogin) return [method];
            return [
              { ...method, kind: "command", label: "Sign in to Claude Pro / Max", command: ["claude", "auth", "login", "--claudeai"] },
              { id: "claude-login-existing", kind: "external", label: "Use shared Claude Code login (not isolated)" },
            ];
          }),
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
    connect: (provider, input) => flow.connect(provider, input),
    connectionStatus: (provider, attempt) => flow.status(provider, attempt),
    cancelConnection: (provider, attempt) => flow.cancel(provider, attempt),
    profiles: () => providerProfiles(host).list(),
    activateProfile: (provider, id) => providerProfiles(host).activate(provider, id),
    renameProfile: (provider, id, label) => providerProfiles(host).rename(provider, id, label),
    deleteProfile: (provider, id) => providerProfiles(host).remove(provider, id),
    profileSettings: async () => providerProfiles(host).settings(),
    setProfileSettings: async (settings) => providerProfiles(host).updateSettings(settings),
  };
}
