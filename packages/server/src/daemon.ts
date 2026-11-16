import { serve } from "@hono/node-server";
import { Cron } from "croner";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import pino from "pino";
import {
  anthropicSummarizer,
  composeNotifiers,
  createGitWorkspace,
  createGithubVcs,
  createLogNotifier,
  createOpenCodeRuntime,
  createShellVerifier,
  createTelegramNotifier,
  resolveGithubToken,
  type TelegramNotifier,
} from "@arise/adapters";
import { parseConfig, type NotifierPort, type Ports } from "@arise/core";
import { ChangeBroadcaster } from "./cdc.js";
import { Engine } from "./engine.js";
import { ensureWebhook } from "./github-hooks.js";
import { createApp } from "./http.js";
import { anthropicNamer } from "./namer.js";
import { defaultOrigins } from "./origin.js";
import { ariseHome, loadEnv, stopFilePath } from "./paths.js";
import { createStaticHandler } from "./static.js";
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

export async function startDaemon(): Promise<DaemonHandle> {
  const home = ariseHome();
  loadEnv(home);
  const log = pino({ level: process.env.ARISE_LOG_LEVEL ?? "info" });
  const port = Number(process.env.ARISE_PORT ?? 7777);
  const locale = process.env.ARISE_LOCALE ?? "vi";
  const secret = ensureSecret(home);
  const stopFile = stopFilePath(home);
  const defaults = parseConfig("");

  let engine!: Engine;
  const agentOf = (name: string) => {
    for (const rt of engine.repos.values()) if (rt.config.agents[name]) return rt.config.agents[name]!;
    return defaults.agents[name];
  };

  const token = await resolveGithubToken();
  const vcs = createGithubVcs(token);
  const runtime = await createOpenCodeRuntime({
    systemFor: (n) => agentOf(n)?.system ?? "",
    readOnly: (n) => agentOf(n)?.access === "read-only",
    databasePath: join(home, "opencode.db"),
  });

  const worktreeRoot = process.env.ARISE_WORKTREE_ROOT ?? join(home, "worktrees");
  mkdirSync(worktreeRoot, { recursive: true });
  const hasAnthropicKey = !!process.env.ANTHROPIC_API_KEY;

  const notifiers: NotifierPort[] = [createLogNotifier((l) => log.info(l), locale)];
  let telegram: TelegramNotifier | undefined;
  if (process.env.ARISE_TELEGRAM_TOKEN && process.env.ARISE_TELEGRAM_CHAT_ID) {
    telegram = createTelegramNotifier({
      token: process.env.ARISE_TELEGRAM_TOKEN,
      chatId: Number(process.env.ARISE_TELEGRAM_CHAT_ID),
      locale,
      onAction: async (questId, action) => {
        if (action === "approve") await engine.approve(questId);
        else if (action === "reject") await engine.reject(questId);
        else await engine.stop(questId);
      },
    });
    notifiers.push(telegram);
  }

  const ports: Ports = {
    runtime,
    workspace: createGitWorkspace(worktreeRoot),
    vcs,
    verify: createShellVerifier({
      summarize: hasAnthropicKey ? anthropicSummarizer(defaults.verify.summarizer.model) : undefined,
    }),
    notifier: composeNotifiers(...notifiers),
  };

  engine = new Engine({
    dbPath: join(home, "arise.db"),
    ports,
    stopFile,
    namer: hasAnthropicKey ? anthropicNamer(defaults.verify.summarizer.model) : undefined,
  });
  engine.loadRepos();

  const cdc = new ChangeBroadcaster(engine.store);
  cdc.start();

  const dashboardDir = process.env.ARISE_DASHBOARD_DIR ?? join(new URL("../../dashboard/dist", import.meta.url).pathname);
  const triggerLabel = process.env.ARISE_TRIGGER_LABEL ?? "agent:ready";

  const slugToPath = new Map<string, string>();
  async function refreshSlugs(): Promise<void> {
    for (const rt of engine.repos.values()) {
      const s = await vcs.slugOf(rt.path).catch(() => null);
      if (s) slugToPath.set(`${s.owner}/${s.repo}`, rt.path);
    }
  }
  await refreshSlugs();

  let tunnel: Tunnel | undefined;
  async function registerHooks(url: string): Promise<void> {
    await refreshSlugs();
    for (const full of slugToPath.keys()) {
      const [owner, repo] = full.split("/") as [string, string];
      await ensureWebhook(vcs.octokit, owner, repo, url, secret).catch((e: Error) => log.warn({ repo: full, err: e.message }, "webhook registration failed"));
    }
  }

  const app = createApp({
    engine,
    cdc,
    allowedOrigins: defaultOrigins(port),
    stopFile,
    staticHandler: existsSync(dashboardDir) ? createStaticHandler(dashboardDir) : undefined,
    onRepoAdded: async () => {
      await refreshSlugs();
      if (tunnel) await registerHooks(tunnel.url);
    },
    webhook: {
      engine,
      secret,
      triggerLabel,
      resolveLocalPath: (full) => slugToPath.get(full),
      fetchIssue: async (full, number) => {
        const [owner, repo] = full.split("/") as [string, string];
        const r = await vcs.octokit.issues.get({ owner, repo, issue_number: number });
        return { title: r.data.title, body: r.data.body ?? "" };
      },
    },
  });

  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  log.info({ port }, "arise daemon listening on loopback");

  if ((process.env.ARISE_TUNNEL ?? "quick") === "quick") {
    try {
      tunnel = await startQuickTunnel(`http://127.0.0.1:${port}`);
      log.info({ url: tunnel.url }, "tunnel up");
      await registerHooks(tunnel.url);
    } catch (e) {
      log.warn({ err: (e as Error).message }, "tunnel unavailable; relying on reconcile polling");
    }
  }

  telegram?.start();
  await engine.recover();
  const cron = new Cron("*/10 * * * *", () => {
    void engine.reconcileAll().catch((e: Error) => log.warn({ err: e.message }, "reconcile failed"));
  });

  return {
    engine,
    port,
    tunnelUrl: tunnel?.url,
    async stop() {
      cron.stop();
      cdc.stop();
      tunnel?.stop();
      await telegram?.stop();
      server.close();
      await runtime.close();
      engine.close();
    },
  };
}
