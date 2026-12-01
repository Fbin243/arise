import { dirname, join } from "node:path";
import type { Host } from "./opencode-client.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeEvents } from "./claude-events.js";
import { ClaudeWorkers } from "./claude-workers.js";
import { claudeRouting } from "./claude-routing.js";
import { claudeEnvironment } from "./claude-environment.js";
import { createClaudeLogin } from "./claude-login.js";
import { defaultClaudeHostSources } from "./profile-usage-host.js";
import type { ProviderDiagnostic } from "@arise/sdk/ports";

function httpStatus(error: unknown): number | undefined {
  const seen = new Set<object>();
  let current = error;
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if ("status" in current && typeof current.status === "number") return current.status;
    if (!("cause" in current)) return undefined;
    current = current.cause;
  }
  return undefined;
}

interface Options {
  root: string;
  env: NodeJS.ProcessEnv;
  warn: (message: string) => void;
  create: (options: { root: string; env: NodeJS.ProcessEnv }) => Promise<Host>;
}

export function claudeHost(base: Host, options: Options): Host {
  const accounts = new ClaudeAccounts(options.root);
  const diagnostics = new Map<string, ProviderDiagnostic>();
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
            await worker.credential.create({
              integrationID: "claude-agent",
              value: { type: "external", methodID: "claude-login" },
              label: "Native account",
            });
          }
          return worker;
        } catch (error) {
          await worker.close();
          throw error;
        }
      } catch (cause) {
        throw new Error("The isolated Claude account runtime could not be prepared. Other accounts were not changed.", { cause });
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
    model: {
      ...base.model,
      list: nativeModels(base, workers, (error) => {
        if (error === undefined) {
          diagnostics.delete("claude-agent");
          return;
        }
        const status = httpStatus(error);
        const diagnostic = {
          provider: "claude-agent",
          operation: "prepare-models",
          message: "Native Claude account preparation failed. Other providers remain available. Retry or reconnect this account.",
          ...(status === undefined ? {} : { status }),
        };
        diagnostics.set("claude-agent", diagnostic);
        options.warn(JSON.stringify(diagnostic));
      }),
    },
    providerDiagnostics: () => [...diagnostics.values()],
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

function nativeModels(base: Host, workers: ClaudeWorkers, report: (error?: unknown) => void): Host["model"]["list"] {
  return async (input, request) => {
    const shared = await base.model.list(input, request);
    try {
      const credentials = await base.credential.list();
      const active = credentials.find((item) => item.integrationID === "claude-agent" && item.active);
      if (active === undefined || workers.accounts.directory(active.id) === undefined) {
        report();
        return shared;
      }
      const native = await (await workers.worker(active.id)).model.list(input, request);
      report();
      return {
        ...shared,
        data: [
          ...shared.data.filter((item) => item.providerID !== "claude-agent"),
          ...native.data.filter((item) => item.providerID === "claude-agent"),
        ],
      };
    } catch (error) {
      report(error);
      return { ...shared, data: shared.data.filter((item) => item.providerID !== "claude-agent") };
    }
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
