import { Cron } from "croner";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import pino from "pino";
import {
  completionSummarizer,
  composeNotifiers,
  createGitWorkspace,
  createGithubVcs,
  createLogNotifier,
  createOpenCodeRuntime,
  createShellVerifier,
  resolveGithubToken,
} from "@arise/adapters";
import { loadRegistries, parseConfig, required, standardLayers, type NotifierPort, type Ports } from "@arise/core";
import { telegramPlugin } from "@arise/plugin-telegram";
import { ActivityHub } from "./activity.js";
import { ChangeBroadcaster } from "./cdc.js";
import { Engine } from "./engine.js";
import { ensureWebhook } from "./github-hooks.js";
import { createApp } from "./http.js";
import { completionNamer } from "./namer.js";
import { defaultOrigins } from "./origin.js";
import { ariseHome, loadEnv, stopFilePath } from "./paths.js";
import { createStaticHandler } from "./static.js";
import { createHost } from "./host.js";
import { setupAccounts } from "./accounts.js";
import type { AgentInfo } from "./model-overrides.js";
import { PluginManager } from "./plugins.js";
import { startQuickTunnel, type Tunnel } from "./tunnel.js";
import { FileLog } from "./logger.js";
import { Scheduler } from "./scheduler.js";
import { fireScheduled, scheduledTriggers } from "./triggers.js";
import { pollDue } from "./watch-poller.js";

export interface DaemonHandle {
  engine: Engine;
  port: number;
  tunnelUrl?: string;
  stop(): Promise<void>;
}

function ensureSecret(home: string): string {
  if (process.env.ARISE_WEBHOOK_SECRET) return process.env.ARISE_WEBHOOK_SECRET;
  const secret = randomBytes(24).toString("hex");
  appendFileSync(join(home, ".env"), `ARISE_WEBHOOK_SECRET=${secret}\n`, { mode: 0o600 });
  process.env.ARISE_WEBHOOK_SECRET = secret;
  return secret;
}

interface EngineRef {
  engine: Engine | undefined;
  plugins: PluginManager | undefined;
}

type Logger = pino.Logger;

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function createHookRegistry(engine: Engine, vcs: ReturnType<typeof createGithubVcs>, secret: string, log: Logger) {
  const slugToPath = new Map<string, string>();
  async function refreshSlugs(): Promise<void> {
    for (const rt of engine.repos.values()) {
      const s = await vcs.slugOf(rt.path).catch(() => null);
      if (s) slugToPath.set(`${s.owner}/${s.repo}`, rt.path);
    }
  }
  async function registerHooks(url: string): Promise<void> {
    await refreshSlugs();
    for (const full of slugToPath.keys()) {
      const [owner, repo] = full.split("/") as [string, string];
      await ensureWebhook(vcs.octokit, owner, repo, url, secret).catch((e: unknown) =>
        log.warn({ repo: full, err: errMessage(e) }, "webhook registration failed"),
      );
    }
  }
  return { slugToPath, refreshSlugs, registerHooks };
}

async function startTunnel(port: number, registerHooks: (url: string) => Promise<void>, log: Logger): Promise<Tunnel | undefined> {
  if ((process.env.ARISE_TUNNEL ?? "quick") !== "quick") return undefined;
  try {
    const tunnel = await startQuickTunnel(`http://127.0.0.1:${port}`);
    log.info({ url: tunnel.url }, "tunnel up");
    await registerHooks(tunnel.url);
    return tunnel;
  } catch (e) {
    log.warn({ err: errMessage(e) }, "tunnel unavailable; relying on reconcile polling");
    return undefined;
  }
}

export async function startDaemon(): Promise<DaemonHandle> {
  const home = ariseHome();
  loadEnv(home);
  const level = process.env.ARISE_LOG_LEVEL ?? "info";
  const fileLog = new FileLog(join(home, "logs", "daemon.log"));
  const log = pino(
    { level },
    pino.multistream([
      { stream: process.stdout, level },
      { stream: fileLog, level },
    ]),
  );
  const port = Number(process.env.ARISE_PORT ?? 7777);
  const locale = process.env.ARISE_LOCALE ?? "vi";
  const secret = ensureSecret(home);
  const stopFile = stopFilePath(home);
  const defaults = parseConfig("");
  const ref: EngineRef = { engine: undefined, plugins: undefined };

  const baseBots = loadRegistries(standardLayers(home, null)).bots;
  const botRegistries = () => [...[...(ref.engine?.repos.values() ?? [])].map((rt) => rt.pipeline.registries.bots), baseBots];

  const vcs = createGithubVcs(await resolveGithubToken());
  const activity = new ActivityHub();
  const baseRuntime = await createOpenCodeRuntime({
    onActivity: (line) => {
      activity.push(line);
    },
  });

  const { accounts, runtime } = await setupAccounts(
    home,
    () => {
      const merged: Record<string, AgentInfo> = {};
      for (const reg of botRegistries().reverse())
        for (const [id, e] of reg) if (e.enabled) merged[id] = { role: e.value.role, model: e.value.model };
      return merged;
    },
    baseRuntime,
  );

  const worktreeRoot = process.env.ARISE_WORKTREE_ROOT ?? join(home, "worktrees");
  mkdirSync(worktreeRoot, { recursive: true });

  const pluginNotifier: NotifierPort = { notify: (e) => required(ref.plugins, "plugins").notifier.notify(e) };
  const ports: Ports = {
    runtime,
    workspace: createGitWorkspace(worktreeRoot),
    vcs,
    verify: createShellVerifier({ summarize: completionSummarizer(runtime.complete, defaults.verify.summarizer.model) }),
    notifier: composeNotifiers(
      createLogNotifier((l) => log.info(l), locale),
      pluginNotifier,
    ),
  };

  const engine = new Engine({
    dbPath: join(home, "arise.db"),
    ports,
    stopFile,
    home,
    namer: completionNamer(runtime.complete, defaults.verify.summarizer.model),
  });
  ref.engine = engine;
  engine.loadRepos();

  const cdc = new ChangeBroadcaster(engine.store);
  cdc.start();
  const host = createHost({
    engine,
    accounts,
    cdc,
    activity,
    stopFile,
    locale,
    log: { info: (m) => log.info(m), warn: (m) => log.warn(m) },
  });
  const plugins = new PluginManager([telegramPlugin], host, join(home, "config.yaml"));
  ref.plugins = plugins;

  const dashboardDir = process.env.ARISE_DASHBOARD_DIR ?? join(import.meta.dir, "../../dashboard/dist");
  const hooks = createHookRegistry(engine, vcs, secret, log);
  await hooks.refreshSlugs();

  const scheduler = new Scheduler({
    list: () => scheduledTriggers(engine),
    fire: async (st, at) => {
      const id = await fireScheduled(engine, st, at);
      log.info({ trigger: st.trigger.id, repo: st.repoName, quest: id }, "scheduled trigger started a quest");
    },
    onError: (st, e) => log.warn({ trigger: st.trigger.id, repo: st.repoName, err: errMessage(e) }, "scheduled trigger failed"),
  });

  const tunnelRef: { current: Tunnel | undefined } = { current: undefined };
  const app = createApp({
    engine,
    accounts,
    cdc,
    activity,
    allowedOrigins: defaultOrigins(port),
    stopFile,
    plugins,
    transcript: baseRuntime,
    log: fileLog,
    scheduler,
    onRegistryChange: () => log.info("registries reloaded"),
    staticHandler: existsSync(dashboardDir) ? createStaticHandler(dashboardDir) : undefined,
    onRepoAdded: async () => {
      await hooks.refreshSlugs();
      if (tunnelRef.current) await hooks.registerHooks(tunnelRef.current.url);
    },
    webhook: {
      engine,
      secret,
      triggerLabel: process.env.ARISE_TRIGGER_LABEL ?? "agent:ready",
      resolveLocalPath: (full) => hooks.slugToPath.get(full),
      onTriggerError: (e) => log.warn({ err: errMessage(e) }, "webhook trigger failed"),
      fetchIssue: async (full, number) => {
        const [owner, repo] = full.split("/") as [string, string];
        const r = await vcs.octokit.issues.get({ owner, repo, issue_number: number });
        return { title: r.data.title, body: r.data.body ?? "" };
      },
    },
  });

  const server = Bun.serve({ fetch: app.fetch, port, hostname: "127.0.0.1", idleTimeout: 0 });
  log.info({ port }, "arise daemon listening on loopback");
  tunnelRef.current = await startTunnel(port, hooks.registerHooks, log);

  await plugins.startEnabled();
  await engine.recover();
  const cron = new Cron("*/10 * * * *", () => {
    void engine.reconcileAll().catch((e: unknown) => log.warn({ err: errMessage(e) }, "reconcile failed"));
  });
  scheduler.start();
  const lastPoll = new Map<string, number>();
  const watchTimer = setInterval(() => {
    void pollDue(engine, lastPoll).catch((e: unknown) => log.warn({ err: errMessage(e) }, "watcher poll failed"));
  }, 15000);

  return {
    engine,
    port,
    tunnelUrl: tunnelRef.current?.url,
    async stop() {
      cron.stop();
      scheduler.stop();
      clearInterval(watchTimer);
      cdc.stop();
      tunnelRef.current?.stop();
      await plugins.stopAll();
      await server.stop();
      await runtime.close();
      engine.close();
    },
  };
}
