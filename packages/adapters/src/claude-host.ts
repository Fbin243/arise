import { dirname, join } from "node:path";
import type { Host } from "./opencode-client.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeEvents } from "./claude-events.js";
import { ClaudeWorkers } from "./claude-workers.js";
import { claudeRouting } from "./claude-routing.js";
import { claudeEnvironment } from "./claude-environment.js";
import { createClaudeLogin } from "./claude-login.js";
import { defaultClaudeHostSources } from "./profile-usage-host.js";
import { providerFailure } from "./claude-diagnostics.js";
import { claudeModels } from "./claude-models.js";
import { prepareClaude, validateClaude } from "./claude-preparation.js";
import { transferClaudeSession } from "./claude-transfer.js";

interface Options {
  root: string;
  env: NodeJS.ProcessEnv;
  warn: (message: string) => void;
  create: (options: { root: string; env: NodeJS.ProcessEnv }) => Promise<Host>;
}

export function claudeHost(base: Host, options: Options): Host {
  const accounts = new ClaudeAccounts(options.root);
  const events = new ClaudeEvents(options.warn);
  events.attach(base);
  const workers = new ClaudeWorkers(
    accounts,
    async (directory) => {
      try {
        return await prepareClaude(
          await options.create({ root: join(dirname(directory), "runtime"), env: claudeEnvironment(options.env, directory) }),
          options.warn,
        );
      } catch (cause) {
        const message = `The isolated Claude account runtime could not be prepared. ${providerFailure("/api/integration/claude-agent/connect/external", cause)}`;
        options.warn(message);
        throw new Error(message, { cause });
      }
    },
    (worker) => events.attach(worker),
  );
  const routed = claudeRouting(base, workers);
  const login = createClaudeLogin(options.env, accounts.root);
  const sessions = { ...routed.sessions, list: nativeListing(base, workers, routed.sessions) };
  const listModels = claudeModels(base, workers, options.warn, options.root);
  return {
    ...base,
    formsEndpoint: routed.endpoint,
    session: sessions,
    sessions,
    message: routed.message,
    permission: routed.permission,
    event: { subscribe: events.subscribe },
    model: { ...base.model, list: listModels },
    listModels: () => listModels({ types: ["chat"] }),
    prepareNative: (directory) =>
      validateClaude(
        () => options.create({ root: join(dirname(directory), "runtime"), env: claudeEnvironment(options.env, directory) }),
        options.warn,
      ),
    claudeLogin: login,
    nativeAccounts: accounts,
    claudeUsageSources: (credential) => {
      const directory = accounts.directory(credential);
      return directory === undefined
        ? defaultClaudeHostSources(options.env["CLAUDE_CONFIG_DIR"], options.env["CLAUDE_SECURESTORAGE_CONFIG_DIR"])
        : defaultClaudeHostSources(directory);
    },
    nativeAuth: (credential) => authenticated(login, accounts.directory(credential)),
    switchNativeAccount: (sessionID, expected, credential) =>
      transferClaudeSession(accounts, (id) => workers.worker(id), { sessionID, expected, credential }),
    withProvider: (provider, credential, run) => workers.withAccount(provider === "claude-agent" ? credential : undefined, run),
    configure: (profiles) => {
      workers.configure(profiles);
      return base.configure?.(profiles) ?? false;
    },
    apply: async (profile) => {
      await base.apply?.(profile);
      await workers.apply(profile);
    },
    close: async () => {
      try {
        const results = await Promise.allSettled([login.close(), events.close(), workers.close()]);
        if (results.some((result) => result.status === "rejected")) throw new Error("Native account runtime cleanup failed");
      } finally {
        await base.close();
      }
    },
  };
}

async function authenticated(login: NonNullable<Host["claudeLogin"]>, directory: string | undefined): Promise<boolean> {
  if (directory === undefined) return false;
  try {
    await login.check(directory);
    return true;
  } catch {
    return false;
  }
}

function nativeListing(base: Host, workers: ClaudeWorkers, sessions: Host["sessions"]): Host["sessions"]["list"] {
  return async (input, request) => {
    const result = await base.sessions.list(input, request);
    const native = await Promise.all(
      workers.accounts.sessions().map((sessionID) => {
        return sessions.get({ sessionID }, request);
      }),
    );
    const search = input?.search?.toLowerCase();
    return {
      ...result,
      data: [...result.data, ...native.filter((session) => search === undefined || session.title?.toLowerCase().includes(search))],
    };
  };
}
