import { OpenCode as RemoteClient } from "@opencode/client";
import { RuntimeConfig } from "./runtime-opencode/config.js";
import { startOwnedServer } from "./runtime-opencode/server.js";
import type { Profile } from "./runtime-opencode/policy.js";

type Client = ReturnType<typeof RemoteClient.make>;
export type Host = Client & {
  sessions: Client["session"];
  close: () => Promise<void>;
  configure?: (profiles: Profile[]) => boolean;
  needsReload?: (profile: Profile) => boolean;
  apply?: (profile?: Profile) => Promise<void>;
  knownServers?: () => string[];
};

export async function connectService(options: {
  root: string;
  env: NodeJS.ProcessEnv;
  lookup: (name: string) => string | undefined;
  warn: (message: string) => void;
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
  return {
    ...client,
    sessions: client.session,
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
    close: () => server.close(),
  };
}
