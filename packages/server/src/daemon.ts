import { serve } from "@hono/node-server";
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
  createTelegramNotifier,
  resolveGithubToken,
  type TelegramControl,
  type TelegramNotifier,
} from "@arise/adapters";
import { parseConfig, required, type NotifierPort, type Ports } from "@arise/core";
import { ChangeBroadcaster } from "./cdc.js";
import { Engine } from "./engine.js";
import { ensureWebhook } from "./github-hooks.js";
import { createApp } from "./http.js";
import { completionNamer } from "./namer.js";
import { defaultOrigins } from "./origin.js";
import { ariseHome, loadEnv, stopFilePath } from "./paths.js";
import { createStaticHandler } from "./static.js";
import { createTelegramControl } from "./telegram-control.js";
import { startTelegramProgress } from "./telegram-progress.js";
import { startQuickTunnel, type Tunnel } from "./tunnel.js";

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
}

type Logger = pino.Logger;

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function lazyControl(ref: EngineRef, stopFile: string): TelegramControl {
  let cached: TelegramControl | undefined;
  const control = (): TelegramControl => {
    cached ??= createTelegramControl(required(ref.engine, "engine"), stopFile);
    return cached;
  };
  return {
    quest: (prompt, opts) => control().quest(prompt, opts),
    status: () => control().status(),
    show: (prefix) => control().show(prefix),
    repos: () => control().repos(),
    act: (action, prefix) => control().act(action, prefix),
    say: (kind, prefix, text) => control().say(kind, prefix, text),
    stopAll: () => control().stopAll(),
    resume: () => control().resume(),
  };
}

function buildNotifiers(
  ref: EngineRef,
  log: Logger,
  locale: string,
  stopFile: string,
): { notifiers: NotifierPort[]; telegram: TelegramNotifier | undefined } {
  const notifiers: NotifierPort[] = [createLogNotifier((l) => log.info(l), locale)];
  const token = process.env.ARISE_TELEGRAM_TOKEN;
  const chatId = process.env.ARISE_TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { notifiers, telegram: undefined };
  const telegram = createTelegramNotifier({ token, chatId: Number(chatId), locale, control: lazyControl(ref, stopFile) });
  notifiers.push(telegram);
  return { notifiers, telegram };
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
  const log = pino({ level: process.env.ARISE_LOG_LEVEL ?? "info" });
  const port = Number(process.env.ARISE_PORT ?? 7777);
  const locale = process.env.ARISE_LOCALE ?? "vi";
  const secret = ensureSecret(home);
  const stopFile = stopFilePath(home);
  const defaults = parseConfig("");
  const ref: EngineRef = { engine: undefined };

  const agentOf = (name: string) => {
    for (const rt of ref.engine?.repos.values() ?? []) if (rt.config.agents[name]) return rt.config.agents[name];
    return defaults.agents[name];
  };

  const vcs = createGithubVcs(await resolveGithubToken());
  const runtime = await createOpenCodeRuntime({
    systemFor: (n) => agentOf(n)?.system ?? "",
    readOnly: (n) => agentOf(n)?.access === "read-only",
  });

  const worktreeRoot = process.env.ARISE_WORKTREE_ROOT ?? join(home, "worktrees");
  mkdirSync(worktreeRoot, { recursive: true });

  const { notifiers, telegram } = buildNotifiers(ref, log, locale, stopFile);
  const ports: Ports = {
    runtime,
    workspace: createGitWorkspace(worktreeRoot),
    vcs,
    verify: createShellVerifier({ summarize: completionSummarizer(runtime.complete, defaults.verify.summarizer.model) }),
    notifier: composeNotifiers(...notifiers),
  };

  const engine = new Engine({
    dbPath: join(home, "arise.db"),
    ports,
    stopFile,
    namer: completionNamer(runtime.complete, defaults.verify.summarizer.model),
  });
  ref.engine = engine;
  engine.loadRepos();

  const cdc = new ChangeBroadcaster(engine.store);
  cdc.start();
  const stopProgress = telegram ? startTelegramProgress(engine, cdc, telegram) : undefined;

  const dashboardDir = process.env.ARISE_DASHBOARD_DIR ?? join(new URL("../../dashboard/dist", import.meta.url).pathname);
  const hooks = createHookRegistry(engine, vcs, secret, log);
  await hooks.refreshSlugs();

  const tunnelRef: { current: Tunnel | undefined } = { current: undefined };
  const app = createApp({
    engine,
    cdc,
    allowedOrigins: defaultOrigins(port),
    stopFile,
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
      fetchIssue: async (full, number) => {
        const [owner, repo] = full.split("/") as [string, string];
        const r = await vcs.octokit.issues.get({ owner, repo, issue_number: number });
        return { title: r.data.title, body: r.data.body ?? "" };
      },
    },
  });

  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  log.info({ port }, "arise daemon listening on loopback");
  tunnelRef.current = await startTunnel(port, hooks.registerHooks, log);

  telegram?.start();
  await engine.recover();
  const cron = new Cron("*/10 * * * *", () => {
    void engine.reconcileAll().catch((e: unknown) => log.warn({ err: errMessage(e) }, "reconcile failed"));
  });

  return {
    engine,
    port,
    tunnelUrl: tunnelRef.current?.url,
    async stop() {
      cron.stop();
      stopProgress?.();
      cdc.stop();
      tunnelRef.current?.stop();
      await telegram?.stop();
      server.close();
      await runtime.close();
      engine.close();
    },
  };
}
