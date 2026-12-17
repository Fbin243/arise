import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import pino from "pino";
import {
  completionSummarizer,
  createLogChannel,
  createOpenCodeAccounts,
  createOpenCodeRuntime,
  createModelsPricing,
  createScratchDirs,
  createScriptRunner,
  createShellRunner,
  type OpenCodeRuntime,
} from "@arise/adapters";
import { createGitRepo, resolveGithubToken } from "@arise/builtins";
import { type EnginePorts, Telemetry, instrumentScripts } from "@arise/core";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { announceUrl, createClientParts, createPublicUrl, type PublicUrl } from "../app/client-parts.js";
import { defaultDoctorContext } from "../app/doctor.js";
import type { AppEnv } from "../app/env.js";
import { ModuleHost } from "../app/module-host.js";
import { QuestService } from "../app/quest-service.js";
import { registryWarnings } from "../app/registry-warnings.js";
import { ensureWorkspace, workspacePath } from "../app/workspace-repo.js";
import { createApp } from "../http/app.js";
import { ApiAuth } from "../http/auth.js";
import { HostAllowlist } from "../http/host-guard.js";
import { createWebhookApp } from "../http/webhooks.js";
import { defaultOrigins } from "../http/origin.js";
import { createStaticHandler } from "../http/static.js";
import { processIdentity } from "../upgrade/runtime.js";
import type { BootUpgrade } from "../upgrade/readiness.js";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { loadConfigFile, userConfigPath } from "../infra/config-files.js";
import { type OtlpHandle, startOtlp } from "../infra/otlp.js";
import { otelTraceSink, pinoSink } from "../infra/telemetry.js";
import { FileLog } from "../infra/logger.js";
import { completionNamer } from "../infra/namer.js";
import { startQuickTunnel, type Tunnel } from "../infra/tunnel.js";
import { Watchdog } from "../infra/watchdog.js";
import { ProcessJanitor, janitorSummary } from "../infra/process-janitor.js";
import { type AssetRoots, resolveAssetRoots } from "./assets.js";
import { type BootConfig, type Vars, bootConfig, isLoopbackHost, readProcessEnv, stopFilePath } from "./env.js";
import { awaitUpgradeLaunch, createUpgradeRuntime, resolveUpgradeBoot } from "./upgrade.js";
import { producerControl } from "./producers.js";
import { type Acquired, acquireHomeLockWithin } from "./home-lock.js";
import { removePidFile, writePidFile } from "./pidfile.js";
import { createRuntimeRegistry } from "./runtime-setup.js";
import { loadSecrets } from "./secrets.js";
import { initializeService } from "./service.js";
import { configureOpenCode } from "./opencode-config.js";
import { startRegistryReload } from "./registry-reload.js";

export interface DaemonHandle {
  service: QuestService;
  port: number;
  tunnelUrl?: string | undefined;
  stop(): Promise<void>;
}

type Logger = pino.Logger;

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function startTunnel(cfg: BootConfig, log: Logger, start = startQuickTunnel): Promise<Tunnel | undefined> {
  if (cfg.tunnel !== "quick") return undefined;
  try {
    const tunnel = await start(`http://127.0.0.1:${cfg.webhookPort}`);
    log.info({ url: tunnel.url }, "tunnel up");
    return tunnel;
  } catch (e) {
    log.warn({ err: errMessage(e) }, "tunnel unavailable; relying on polling");
    return undefined;
  }
}

function createLogger(cfg: BootConfig): { log: Logger; fileLog: FileLog } {
  const fileLog = new FileLog(join(cfg.home, "logs", "daemon.log"));
  const level = cfg.logLevel;
  const log = pino(
    { level },
    pino.multistream([
      { stream: process.stdout, level },
      { stream: fileLog, level },
    ]),
  );
  return { log, fileLog };
}

interface Infrastructure {
  pricing: { messageCost?: (value: unknown) => Promise<number | undefined> };
  cfg: BootConfig;
  roots: AssetRoots;
  env: AppEnv;
  log: Logger;
  fileLog: FileLog;
  locale: string;
  runtime: OpenCodeRuntime;
  accounts: ProviderAuthPort;
  activity: ActivityHub;
  ports: EnginePorts;
  moduleHost: ModuleHost;
  telemetry: Telemetry;
  otlp: OtlpHandle | undefined;
}

async function buildInfrastructure(vars: Vars): Promise<Infrastructure> {
  const cfg = bootConfig(vars);
  mkdirSync(cfg.home, { recursive: true, mode: 0o700 });
  const roots = await resolveAssetRoots(cfg.home);
  const { log, fileLog } = createLogger(cfg);
  const env = await loadSecrets(cfg.home, vars, resolveGithubToken, { explicitApiToken: !isLoopbackHost(cfg.host) });
  const userConfig = loadConfigFile(userConfigPath(cfg.home)).config;
  const locale = cfg.locale ?? userConfig.notify.locale;
  const otlp = await startOtlp(userConfig.observability.otlp, { lookup: (name) => env.get(name) });
  const telemetry = new Telemetry({ log: pinoSink(log), trace: otelTraceSink() });
  const summaryModel = userConfig.summarizer.model ?? userConfig.model;
  const activity = new ActivityHub();
  const pricing: Infrastructure["pricing"] = {};
  const runtime = await createOpenCodeRuntime({
    home: cfg.home,
    contextLimits: userConfig.contextLimits,
    priceMessage: async (value) => pricing.messageCost?.(value),
    inheritedEnv: env.inherited(),
    warn: (message) => log.warn(message),
    env: (name) => env.get(name),
    onActivity: (line) => {
      activity.push(line);
    },
  });
  mkdirSync(cfg.worktreeRoot, { recursive: true });
  const ports: EnginePorts = {
    script: instrumentScripts(
      createScriptRunner(() => env.inherited()),
      telemetry,
    ),
    runtime,
    repo: createGitRepo(cfg.worktreeRoot),
    workdir: createScratchDirs(runtime.host.evictLocation),
    shell: createShellRunner({
      env: env.inherited(),
      ...(summaryModel === undefined ? {} : { summarize: completionSummarizer(runtime.complete, summaryModel) }),
    }),
  };
  const moduleHost = new ModuleHost({
    assetsDir: roots.builtins,
    env: (name) => env.get(name),
    log: { info: (m) => log.info(m), warn: (m) => log.warn(m) },
  });
  return {
    pricing,
    cfg,
    roots,
    env,
    log,
    fileLog,
    locale,
    runtime,
    accounts: createOpenCodeAccounts(runtime.host),
    activity,
    ports,
    moduleHost,
    telemetry,
    otlp,
  };
}

function buildService(infra: Infrastructure, onDatabaseBackup: (path: string) => void): QuestService {
  const { cfg, env, log, runtime, ports, moduleHost } = infra;
  const config = loadConfigFile(userConfigPath(cfg.home)).config;
  return new QuestService(
    {
      dbPath: join(cfg.home, "arise.db"),
      onDatabaseBackup,
      ports,
      stopFile: stopFilePath(cfg.home),
      home: cfg.home,
      defaultsDir: infra.roots.defaults,
      ...(cfg.workspace === undefined ? {} : { workspace: cfg.workspace }),
      env,
      runtimes: () => createRuntimeRegistry(runtime),
      pendingForms: runtime.pendingForms.forQuest,
      modules: moduleHost,
      channels: [createLogChannel((line) => log.info(line), infra.locale)],
      namer: async (prompt) => {
        const model = config.summarizer.model ?? config.model;
        return model === undefined ? null : await completionNamer(runtime.complete, model)(prompt);
      },
      telemetry: infra.telemetry,
      onRegistriesReload: (registries) => configureOpenCode(runtime, registries, (message) => log.warn(message)),
    },
    { ...defaultDoctorContext(stopFilePath(cfg.home)) },
  );
}

async function prepare(service: QuestService, infra: Infrastructure, maintenance: boolean): Promise<void> {
  const { cfg, log } = infra;
  infra.pricing.messageCost = createModelsPricing(service.store.catalogs, { warn: (message) => log.warn(message) }).messageCost;
  service.config.loadRepos();
  try {
    if (!maintenance) await ensureWorkspace(service.config, workspacePath(cfg.home, cfg.workspace));
  } catch (e) {
    log.warn({ err: errMessage(e) }, "workspace repository unavailable");
  }
  for (const problem of service.reloadAll()) log.warn({ problem }, "registry problem");
  for (const warning of registryWarnings(service.config.baseRegistries)) log.warn({ warning }, "registry warning");
}

function httpApp(
  infra: Infrastructure,
  parts: {
    service: QuestService;
    cdc: ChangeBroadcaster;
    url: PublicUrl;
    hosts: HostAllowlist;
    upgrade: ReturnType<typeof createUpgradeRuntime>;
    janitor: ProcessJanitor;
  },
) {
  const { service, cdc, url, hosts } = parts;
  const { cfg, log, fileLog, activity, accounts, runtime, moduleHost } = infra;
  const dashboardDir = cfg.dashboardDir ?? infra.roots.dashboard;
  const auth = new ApiAuth(infra.env.get("ARISE_API_TOKEN") ?? "");
  const app = createApp({
    ...parts.upgrade,
    janitor: parts.janitor,
    auth,
    engine: service,
    accounts,
    cdc,
    activity,
    allowedOrigins: defaultOrigins(cfg.port, hosts.origins()),
    hosts,
    stopFile: service.stopFile,
    integrations: moduleHost,
    publicUrl: () => url.current,
    transcript: runtime,
    transcriptPages: runtime,
    forms: runtime.forms,
    log: fileLog,
    onRegistryChange: () => {
      log.info("registries reloaded");
    },
    staticHandler: existsSync(dashboardDir) ? createStaticHandler(dashboardDir) : undefined,
    identity: () => processIdentity(cfg.parentPid),
    restart: () => {
      setTimeout(() => process.kill(process.pid, "SIGUSR2"), 200);
    },
  });
  return { app, auth };
}

export async function startDaemon(vars: Vars = readProcessEnv()): Promise<DaemonHandle> {
  const { home } = bootConfig(vars);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  await awaitUpgradeLaunch(home, vars);
  const lock = await acquireHomeLockWithin(home, process.pid, 5000);
  if (!lock.ok) throw startupLockError(home, lock);
  try {
    return await startOwned(vars, lock, resolveUpgradeBoot(home, vars));
  } catch (error) {
    lock.release();
    throw error;
  }
}

function startupLockError(home: string, lock: Extract<Acquired, { ok: false }>): Error {
  if ("holder" in lock) return new Error(`another arise daemon (pid ${String(lock.holder.pid)}) already owns ${home}`);
  const { guard, conflict } = lock;
  switch (conflict.kind) {
    case "live":
      return new Error(`another arise daemon (pid ${String(conflict.pid)}) holds the startup guard ${guard}`);
    case "unverifiable":
      return new Error(`cannot verify ownership of the daemon startup guard ${guard}`);
    case "stale":
      return new Error(`could not safely recover the stale daemon startup guard ${guard}`, { cause: conflict.cause });
  }
}

async function startOwned(vars: Vars, lock: Extract<Acquired, { ok: true }>, boot: BootUpgrade | undefined): Promise<DaemonHandle> {
  const infra = await buildInfrastructure(vars);
  const service = await initializeOwned(infra, boot);
  await prepare(service, infra, boot !== undefined);
  const cdc = new ChangeBroadcaster(service.store);
  const offForms = infra.runtime.pendingForms.subscribe((id) => cdc.publishRuntimeForms(id));
  let ready = false;
  const registryReload = startRegistryReload(infra.cfg.home, service, infra.log, { cdc, ready: () => ready });
  try {
    const daemon = await serveOwned(
      {
        infra,
        lock,
        boot,
        service,
        cdc,
        stopRegistryReload: () => {
          registryReload?.stop();
          offForms();
        },
      },
      vars,
    );
    ready = true;
    return daemon;
  } catch (error) {
    registryReload?.stop();
    offForms();
    cdc.stop();
    throw error;
  }
}

async function serveOwned(
  startup: {
    infra: Infrastructure;
    lock: Extract<Acquired, { ok: true }>;
    boot: BootUpgrade | undefined;
    service: QuestService;
    cdc: ChangeBroadcaster;
    stopRegistryReload(): void;
  },
  vars: Vars,
): Promise<DaemonHandle> {
  const { infra, lock, boot, service, cdc, stopRegistryReload } = startup;
  const { cfg, log, runtime, moduleHost, otlp } = infra;
  const url = createPublicUrl();
  const watchdog = new Watchdog(
    service.recovery,
    () => service.config.baseConfig.recovery.watchdogMin,
    (message) => service.life.event("watchdog", "error", message),
  );
  const producers = producerControl({ service, watchdog, boot });

  cdc.start();
  bindModules({ infra, service, cdc, url });
  const hosts = new HostAllowlist(cfg.allowedHosts);
  const webhookHosts = new HostAllowlist(cfg.allowedHosts);
  const tunnels = tunnelState(cfg, log, { hosts: webhookHosts, url });
  const janitor = new ProcessJanitor(join(cfg.home, "state", "ownership"), (report) => {
    log.info({ report }, "ownership reconciliation");
    service.bus.emit("arise.janitor.completed", janitorSummary(report), {
      key: `janitor:${String(report.completedAt)}`,
      source: "janitor",
    });
  });
  const activate = async () => {
    await tunnels.start();
    await producers.activate();
  };
  const upgrade = createUpgradeRuntime({
    cfg,
    vars,
    service,
    boot,
    dashboardDir: cfg.dashboardDir ?? infra.roots.dashboard,
    ...producers,
    activate,
    report: (error) => log.error({ err: errMessage(error) }, "upgrade failed"),
  });
  const { app, auth } = httpApp(infra, { service, cdc, url, hosts, upgrade, janitor });

  const server = Bun.serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host, idleTimeout: 0 });
  const webhooks = Bun.serve({ fetch: createWebhookApp(service, webhookHosts).fetch, port: cfg.webhookPort, hostname: "127.0.0.1" });
  announceListener(infra, auth);
  announceUrl(url, `http://127.0.0.1:${cfg.webhookPort}`);
  if (boot === undefined) await activate();
  writePidFile(cfg.home, process.pid, cfg.parentPid);
  janitor.start();
  service.chats.resume();

  return {
    service,
    port: cfg.port,
    get tunnelUrl() {
      return tunnels.url();
    },
    async stop() {
      stopRegistryReload();
      removePidFile(cfg.home, process.pid);
      service.automation.cron.stop();
      watchdog.stop();
      janitor.stop();
      cdc.stop();
      tunnels.stop();
      await moduleHost.stopAll();
      await server.stop(true);
      await webhooks.stop(true);
      const drained = await service.quiesce();
      await runtime.close();
      if (drained) {
        service.close();
        lock.release();
      } else log.warn("shutdown grace elapsed with work in flight; database left open until exit");
      await otlp?.shutdown();
    },
  };
}

function tunnelState(cfg: BootConfig, log: Logger, parts: { hosts: HostAllowlist; url: PublicUrl }) {
  let tunnel: Tunnel | undefined;
  let started = false;
  return {
    start: async () => {
      if (started) return;
      started = true;
      tunnel = await startTunnel(cfg, log);
      if (tunnel !== undefined) {
        parts.hosts.add(new URL(tunnel.url).hostname);
        announceUrl(parts.url, tunnel.url);
      }
    },
    stop: () => tunnel?.stop(),
    url: () => tunnel?.url,
  };
}

async function initializeOwned(infra: Infrastructure, boot: BootUpgrade | undefined): Promise<QuestService> {
  try {
    const service = initializeService((onBackup) => buildService(infra, onBackup), infra.log);
    if (boot !== undefined) service.maintenance.holdAtBoot(boot.operation);
    return service;
  } catch (error) {
    await infra.runtime.close();
    await infra.otlp?.shutdown();
    throw error;
  }
}

function bindModules(d: { infra: Infrastructure; service: QuestService; cdc: ChangeBroadcaster; url: PublicUrl }): void {
  const { infra, service, cdc, url } = d;
  infra.moduleHost.bindClient(() => ({
    parts: createClientParts({ app: service, activity: infra.activity, cdc, url }),
    context: {
      secrets: infra.env,
      log: { info: (m) => infra.log.info(m), warn: (m) => infra.log.warn(m) },
      locale: infra.locale,
      providers: infra.accounts,
      apiUrl: `http://127.0.0.1:${infra.cfg.port}`,
    },
  }));
}

function announceListener(infra: Infrastructure, auth: ApiAuth): void {
  const { cfg, log } = infra;
  if (isLoopbackHost(cfg.host)) log.info({ port: cfg.port }, "arise daemon listening on loopback");
  else
    log.warn({ host: cfg.host, port: cfg.port }, "arise daemon bound beyond loopback; keep the authenticated API behind a trusted network");
  log.info({ url: `http://127.0.0.1:${cfg.port}/auth?token=${auth.loginCode()}` }, "dashboard one-time login (expires in two minutes)");
}
