import { dirname, join } from "node:path";
import type { Host } from "./opencode-client.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeEvents } from "./claude-events.js";
import { ClaudeWorkers } from "./claude-workers.js";
import { claudeRouting } from "./claude-routing.js";
import { claudeEnvironment } from "./claude-environment.js";
import { createClaudeLogin } from "./claude-login.js";
import { defaultClaudeHostSources } from "./profile-usage-host.js";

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
        const worker = await options.create({ root: join(dirname(directory), "runtime"), env: claudeEnvironment(options.env, directory) });
        try {
          const credentials = await worker.credential.list();
          if (!credentials.some((item) => item.integrationID === "claude-agent")) {
            await worker.integration.connect.external({ integrationID: "claude-agent", methodID: "claude-login", label: "Native account" });
          }
          return worker;
        } catch (error) {
          await worker.close();
          throw error;
        }
      } catch {
        throw new Error("The isolated Claude account runtime could not be prepared. Other accounts were not changed.");
      }
    },
    (worker) => events.attach(worker),
  );
  const routed = claudeRouting(base, workers);
  const login = createClaudeLogin(options.env, accounts.root);
  const sessions = { ...routed.sessions, list: nativeListing(base, workers, routed.sessions) };
  return {
    ...base,
    session: sessions,
    sessions,
    message: routed.message,
    permission: routed.permission,
    event: { subscribe: events.subscribe },
    model: { ...base.model, list: nativeModels(base, workers, options.warn) },
    claudeLogin: login,
    nativeAccounts: accounts,
    claudeUsageSources: (credential) => {
      const directory = accounts.directory(credential);
      return directory === undefined
        ? defaultClaudeHostSources(options.env["CLAUDE_CONFIG_DIR"], options.env["CLAUDE_SECURESTORAGE_CONFIG_DIR"])
        : defaultClaudeHostSources(directory);
    },
    nativeAuth: (credential) => authenticated(login, accounts.directory(credential)),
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

function nativeModels(base: Host, workers: ClaudeWorkers, warn: Options["warn"]): Host["model"]["list"] {
  return async (input, request) => {
    const credentials = await base.credential.list();
    const active = credentials.find((item) => item.integrationID === "claude-agent" && item.active);
    if (active === undefined || workers.accounts.directory(active.id) === undefined) return base.model.list(input, request);
    const [shared, native] = await Promise.allSettled([
      Promise.resolve().then(() => base.model.list(input, request)),
      workers.worker(active.id).then((worker) => worker.model.list(input, request)),
    ]);
    return combineModels(shared, native, warn);
  };
}

type Models = Awaited<ReturnType<Host["model"]["list"]>>;

function combineModels(shared: PromiseSettledResult<Models>, native: PromiseSettledResult<Models>, warn: Options["warn"]): Models {
  if (shared.status === "rejected") warn("Model discovery: shared providers are unavailable. Check the shared runtime and retry.");
  if (native.status === "rejected")
    warn("Model discovery: the isolated Claude provider is unavailable. Check the native account and retry.");
  const result = shared.status === "fulfilled" ? shared.value : undefined;
  const isolated = native.status === "fulfilled" ? native.value : undefined;
  const response = result ?? isolated;
  if (response === undefined) throw new Error("Model discovery is unavailable. Check provider runtimes and retry.");
  return {
    ...response,
    data: [
      ...(result?.data.filter((item) => item.providerID !== "claude-agent") ?? []),
      ...(isolated?.data.filter((item) => item.providerID === "claude-agent") ?? []),
    ],
  };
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
