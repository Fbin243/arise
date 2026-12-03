import { OpenCode as RemoteClient } from "@opencode/client";
import { RuntimeConfig } from "./runtime-opencode/config.js";
import { startOwnedServer } from "./runtime-opencode/server.js";
import type { Profile } from "./runtime-opencode/policy.js";
import { fileProfileSettings, memoryProfileSettings, type ProfileSettingsStore } from "./profile-settings.js";
import { providerProfiles } from "./provider-profiles.js";
import { createClaudeLogin, type ClaudeLogin } from "./claude-login.js";
import { claudeHost } from "./claude-host.js";
import type { ClaudeAccounts } from "./claude-accounts.js";
import type { ClaudeHostSources } from "./profile-usage-host.js";
import { checkClaudeConnection } from "./claude-capability.js";

type Client = ReturnType<typeof RemoteClient.make>;
export type Host = Client & {
  sessions: Client["session"];
  endpoint?: { url: string; headers: Record<string, string>; request: typeof fetch };
  nativeAccounts?: ClaudeAccounts;
  nativeAuth?: (credential: string) => Promise<boolean>;
  claudeUsageSources?: (credential: string) => ClaudeHostSources;
  withProvider?: <T>(provider: string, credential: string | undefined, run: () => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
  configure?: (profiles: Profile[]) => boolean;
  needsReload?: (profile: Profile) => boolean;
  apply?: (profile?: Profile) => Promise<void>;
  knownServers?: () => string[];
  claudeLogin?: ClaudeLogin;
  checkClaudeConnection?: () => Promise<void>;
  modelListing?: (...args: Parameters<Client["model"]["list"]>) => Promise<{
    location: Awaited<ReturnType<Client["model"]["list"]>>["location"];
    data: Awaited<ReturnType<Client["model"]["list"]>>["data"];
    errors: { provider: string; message: string }[];
  }>;
  prepareProvider?: (provider: string) => Promise<string | undefined>;
  profileSettings?: ProfileSettingsStore;
  reportProviderQuota?: (
    provider: string,
    error: { type?: string; message: string; status?: number; response?: { body: string }; retryAfterMs?: number },
    expected?: string,
  ) => Promise<string | undefined>;
};

export async function connectService(options: {
  root: string;
  env: NodeJS.ProcessEnv;
  lookup: (name: string) => string | undefined;
  warn: (message: string) => void;
  settingsFile?: string;
  accountWorker?: boolean;
}): Promise<Host> {
  const config = new RuntimeConfig(options.root, options.lookup, options.warn);
  const server = await startOwnedServer(options);
  const longPollFetch: typeof globalThis.fetch = Object.assign(
    async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      await server.ensure();
      return globalThis.fetch(input, { ...init, timeout: false });
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  const client = RemoteClient.make({ baseUrl: server.url, fetch: longPollFetch, headers: server.headers });
  const claudeLogin = createClaudeLogin(options.env);
  const base: Host = {
    ...client,
    sessions: client.session,
    claudeLogin,
    endpoint: { url: server.url, headers: server.headers, request: longPollFetch },
    profileSettings: options.settingsFile === undefined ? memoryProfileSettings() : fileProfileSettings(options.settingsFile),
    configure: (profiles) => config.replace(profiles),
    needsReload: (profile) => config.needs(profile),
    apply: async (profile) => {
      const loaded = config.commit(profile);
      await client.location.reload();
      const location = { directory: config.directory };
      for (let attempt = 0; ; attempt += 1) {
        const agents = new Set((await client.agent.list({ location })).data.map((agent) => agent.id));
        const skills = JSON.stringify(await client.skill.list({ location }));
        const ready = config.agents().every((id) => agents.has(id)) && loaded.every((name) => skills.includes(name));
        if (ready) return;
        if (attempt >= 100) throw new Error("OpenCode did not load the generated configuration");
        await Bun.sleep(50);
      }
    },
    knownServers: () => config.servers(),
    close: async () => {
      try {
        await claudeLogin.close();
      } finally {
        await server.close();
      }
    },
  };
  base.checkClaudeConnection = () => checkClaudeConnection(base);
  const host = options.accountWorker
    ? base
    : claudeHost(base, {
        ...options,
        create: (worker) => connectService({ ...options, ...worker, accountWorker: true }),
      });
  const accounts = providerProfiles(host);
  host.prepareProvider = async (provider) => {
    let active: string | undefined;
    try {
      active = await accounts.prepare(provider);
    } catch {
      options.warn("Provider quota could not be checked; retaining the current profile.");
      if (provider === "claude-agent") {
        try {
          active = (await host.credential.list()).find((credential) => credential.integrationID === provider && credential.active)?.id;
        } catch {
          throw new Error("The native Claude account could not be identified. No request was sent.");
        }
      }
    }
    return active;
  };
  host.reportProviderQuota = async (provider, error, expected) => {
    let switched: string | undefined;
    try {
      switched = await accounts.report(provider, error, expected);
    } catch {
      options.warn("Provider profile rotation failed; no task was replayed.");
    }
    return switched;
  };
  return host;
}
