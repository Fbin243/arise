import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import pino from "pino";
import {
  completionSummarizer,
  composeNotifiers,
  createGitWorkspace,
  createLogNotifier,
  createOpenCodeRuntime,
  createScriptRunner,
  createShellRunner,
  resolveGithubToken,
} from "@arise/adapters";
import {
  ConfigSchema,
  DEFAULTS_DIR,
  integrationSettings,
  type NotifierPort,
  type Ports,
  loadRegistriesUnchecked,
  parseConfig,
  standardLayers,
  warnRegistries,
} from "@arise/core";
import { ActivityHub } from "./activity.js";
import { ChangeBroadcaster } from "./cdc.js";
import { readYamlFile, userConfigPath } from "./config-files.js";
import { Engine } from "./engine.js";
import { ensureWorkspace } from "./workspace-repo.js";
import { IntegrationHost } from "./integration-host.js";
import { createApp } from "./http.js";
import { completionNamer } from "./namer.js";
import { defaultOrigins } from "./origin.js";
import { ariseHome, loadEnv, stopFilePath } from "./paths.js";
import { createScriptNotifier } from "./notifier-scripts.js";
import { createStaticHandler } from "./static.js";
import { createHost, createHostBus } from "./host.js";
import { setupAccounts } from "./accounts.js";
import type { AgentInfo } from "./model-overrides.js";
import { startQuickTunnel, type Tunnel } from "./tunnel.js";
import { FileLog } from "./logger.js";
import { Watchdog } from "./watchdog.js";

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

type Logger = pino.Logger;

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function startTunnel(port: number, log: Logger): Promise<Tunnel | undefined> {
  if ((process.env.ARISE_TUNNEL ?? "quick") !== "quick") return undefined;
  try {
    const tunnel = await startQuickTunnel(`http://127.0.0.1:${port}`);
    log.info({ url: tunnel.url }, "tunnel up");
    return tunnel;
  } catch (e) {
    log.warn({ err: errMessage(e) }, "tunnel unavailable; relying on polling");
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
  ensureSecret(home);
  const stopFile = stopFilePath(home);
  const defaults = parseConfig("");
  const githubToken = await resolveGithubToken();
  if (githubToken !== undefined) process.env.GITHUB_TOKEN ??= githubToken;

  const integrations = new IntegrationHost({ log: { info: (m) => log.info(m), warn: (m) => log.warn(m) } });
  const baseSet = integrations.setFor(integrationSettings(ConfigSchema.parse(readYamlFile(userConfigPath(home)))));
  const overrides = integrations.overrides(baseSet);
  const engineRef: { current: Engine | undefined } = { current: undefined };
  const baseBots = loadRegistriesUnchecked(standardLayers(home, null, DEFAULTS_DIR, baseSet.layers())).registries.bots;
  const botRegistries = () => [...[...(engineRef.current?.repos.values() ?? [])].map((rt) => rt.pipeline.registries.bots), baseBots];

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

  const ports: Ports = {
    script: createScriptRunner(),
    runtime: overrides.runtime ?? runtime,
    workspace: overrides.workspace ?? createGitWorkspace(worktreeRoot),
    shell: overrides.shell ?? createShellRunner({ summarize: completionSummarizer(runtime.complete, defaults.summarizer.model) }),
    notifier: composeNotifiers(
      createLogNotifier((l) => log.info(l), locale),
      integrations.notifier satisfies NotifierPort,
      createScriptNotifier(() => engineRef.current),
    ),
  };

  const engine = new Engine({
    dbPath: join(home, "arise.db"),
    ports,
    stopFile,
    home,
    integrations,
    namer: completionNamer(runtime.complete, defaults.summarizer.model),
  });
  engineRef.current = engine;
  engine.loadRepos();
  try {
    ensureWorkspace(engine, home);
  } catch (e) {
    log.warn({ err: errMessage(e) }, "workspace repository unavailable");
  }
  for (const problem of engine.reloadAll()) log.warn({ problem }, "registry problem");
  for (const warning of warnRegistries(engine.baseRegistries)) log.warn({ warning }, "registry warning");

  const cdc = new ChangeBroadcaster(engine.store);
  cdc.start();
  const hostBus = createHostBus();
  const host = createHost({
    engine,
    accounts,
    cdc,
    activity,
    stopFile,
    locale,
    log: { info: (m) => log.info(m), warn: (m) => log.warn(m) },
    notifier: (e) => ports.notifier.notify(e),
    bus: hostBus,
  });
  integrations.bindHost(() => host);

  const dashboardDir = process.env.ARISE_DASHBOARD_DIR ?? join(import.meta.dir, "../../dashboard/dist");
  const announceRepo = (path: string): Promise<void> => {
    const repo = [...engine.repos.values()].find((r) => r.path === path);
    if (repo !== undefined) for (const fn of [...hostBus.repoListeners]) fn({ id: repo.id, path: repo.path, name: repo.name });
    return Promise.resolve();
  };
  engine.repoAddedHook = announceRepo;
  const doctor = { stopFile, startedAt: Date.now(), exists: existsSync };
  const watchdog = new Watchdog(engine, doctor);
  const app = createApp({
    engine,
    watchdog,
    doctor,
    accounts,
    cdc,
    activity,
    allowedOrigins: defaultOrigins(port),
    stopFile,
    integrations,
    publicUrl: () => hostBus.publicUrl,
    transcript: baseRuntime,
    log: fileLog,
    onRegistryChange: () => log.info("registries reloaded"),
    staticHandler: existsSync(dashboardDir) ? createStaticHandler(dashboardDir) : undefined,
    onRepoAdded: announceRepo,
  });

  const server = Bun.serve({ fetch: app.fetch, port, hostname: "127.0.0.1", idleTimeout: 0 });
  log.info({ port }, "arise daemon listening on loopback");
  const tunnel = await startTunnel(port, log);
  if (tunnel !== undefined) {
    hostBus.publicUrl = tunnel.url;
    for (const fn of [...hostBus.urlListeners]) fn(tunnel.url);
  }

  await engine.reconcileIntegrations();
  await engine.recover();
  engine.cron.start();
  engine.watches.start();
  engine.startTimers();
  watchdog.start();

  return {
    engine,
    port,
    tunnelUrl: tunnel?.url,
    async stop() {
      engine.cron.stop();
      watchdog.stop();
      cdc.stop();
      tunnel?.stop();
      await integrations.stopAll();
      await server.stop(true);
      await runtime.close();
      engine.close();
    },
  };
}
