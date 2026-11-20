import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { existsSync, writeFileSync, rmSync } from "node:fs";
import type { Engine } from "./engine.js";
import type { ActivityHub } from "./activity.js";
import type { ChangeBroadcaster } from "./cdc.js";
import { isAllowedOrigin } from "./origin.js";
import { SignalSchema } from "@arise/sdk/plugin";
import type { ProviderAuthPort as AccountsHost, TranscriptPort } from "@arise/sdk/ports";
import { mountAccounts } from "./accounts-routes.js";
import type { IntegrationHost } from "./integration-host.js";
import { mountExt } from "./routes-automation.js";
import { handleHook } from "./webhook-router.js";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { FileLog } from "./logger.js";
import { HttpError } from "./registry-store.js";
import { mountOps } from "./routes-ops.js";
import { mountRecovery } from "./routes-recovery.js";
import type { DoctorContext } from "./doctor.js";
import type { Watchdog } from "./watchdog.js";
import { mountRegistries } from "./routes-registry.js";
import { defaultRepo } from "./workspace-repo.js";
import { mountScripts } from "./routes-scripts.js";
import { mountWatches } from "./routes-watch.js";

async function readBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => ({}));
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

function field(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === "string" ? value.trim() : "";
}

export interface HttpDeps {
  engine: Engine;
  accounts: AccountsHost;
  cdc: ChangeBroadcaster;
  activity: ActivityHub;
  allowedOrigins: string[];
  stopFile: string;
  integrations?: IntegrationHost | undefined;
  publicUrl?: () => string | undefined;
  transcript?: TranscriptPort;
  staticHandler?: ((path: string) => Promise<Response | null>) | undefined;
  onRepoAdded?: (path: string) => Promise<void>;
  log?: FileLog | undefined;
  onRegistryChange?: (() => void) | undefined;
  watchdog?: Watchdog;
  doctor?: DoctorContext;
}

function mountEvents(api: Hono, d: HttpDeps): void {
  api.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      const off = d.cdc.subscribe((changes) => {
        void stream.writeSSE({ event: "change", data: JSON.stringify(changes) });
      });
      const offActivity = d.activity.subscribe((line) => {
        void stream.writeSSE({ event: "activity", data: JSON.stringify(line) });
      });
      stream.onAbort(() => {
        off();
        offActivity();
      });
      await stream.writeSSE({ event: "ready", data: "{}" });
      while (!stream.aborted) {
        await stream.sleep(15000);
        await stream.writeSSE({ event: "ping", data: "{}" });
      }
    }),
  );
}

function mountWorktrees(api: Hono, d: HttpDeps): void {
  api.get("/quests/:id/worktrees", async (c) => c.json(await d.engine.worktrees(c.req.param("id"))));
  api.post("/quests/:id/worktree", async (c) => {
    const body = await readBody(c);
    const target = field(body, "target");
    if (target === "") return c.json({ error: "target required" }, 400);
    const plan = await d.engine.switchWorktree(c.req.param("id"), target, body.confirm === true);
    switch (plan.kind) {
      case "confirm":
        return c.json({ needsConfirm: true, reasons: plan.reasons }, 409);
      case "refuse":
        return c.json({ error: plan.reason }, 422);
      case "switch":
        return c.json({ ok: true, worktree: plan.dir, branch: plan.branch });
    }
  });
}

function mountTranscript(api: Hono, d: HttpDeps): void {
  api.get("/quests/:id/transcript", async (c) => {
    const id = c.req.param("id");
    const q = d.engine.store.quests.get(id);
    if (!q) return c.json({ error: "not found" }, 404);
    if (d.transcript === undefined) return c.json({ error: "transcript unavailable" }, 503);
    const named = d.engine.store.stepState.sessions(q.id).map((s) => s.sessionId);
    const known = [q.session_id, ...named].filter((s): s is string => s !== null);
    try {
      return c.json({ sessions: await d.transcript.transcript(q.id, known) });
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
    }
  });
}

export function createApp(d: HttpDeps): Hono {
  const app = new Hono();

  const hook = async (c: Context, id: string) => {
    const raw = await c.req.text();
    const headers = Object.fromEntries([...c.req.raw.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]));
    const r = await handleHook(d.engine, id, headers, raw);
    return c.text(r.body, r.status as ContentfulStatusCode);
  };
  app.post("/hooks/:id", (c) => hook(c, c.req.param("id")));
  app.post("/webhooks/github", (c) => hook(c, "github"));

  const api = new Hono();
  api.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (!isAllowedOrigin(origin, d.allowedOrigins)) return c.json({ error: "origin not allowed" }, 403);
    if (origin) {
      c.header("access-control-allow-origin", origin);
      c.header("vary", "origin");
      c.header("access-control-allow-headers", "content-type");
      c.header("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    return next();
  });

  api.get("/health", (c) => c.json({ ok: true, stop: existsSync(d.stopFile) }));
  api.get("/repos", (c) => c.json(d.engine.store.repos.all()));
  api.post("/repos", async (c) => {
    const path = field(await readBody(c), "path");
    if (path === "") return c.json({ error: "path required" }, 400);
    const rt = d.engine.addRepo(path);
    await d.engine.reconcileIntegrations();
    await d.onRepoAdded?.(path);
    return c.json({ id: rt.id, name: rt.name });
  });
  api.get("/quests", (c) => c.json(d.engine.list()));
  api.post("/quests", async (c) => {
    const body = await readBody(c);
    const repo = field(body, "repo");
    const prompt = field(body, "prompt");
    if (prompt === "") return c.json({ error: "prompt required" }, 400);
    const pipeline = field(body, "pipeline");
    const facts =
      typeof body.facts === "object" && body.facts !== null && !Array.isArray(body.facts)
        ? (body.facts as Record<string, unknown>)
        : undefined;
    const id = await d.engine.quest(repo === "" ? defaultRepo(d.engine).id : repo, prompt, {
      ...(pipeline === "" ? {} : { pipeline }),
      ...(facts === undefined ? {} : { facts }),
    });
    return c.json({ id });
  });
  api.get("/quests/:id", (c) => {
    const detail = d.engine.detail(c.req.param("id"));
    return detail ? c.json(detail) : c.json({ error: "not found" }, 404);
  });
  api.get("/quests/:id/activity", (c) => c.json(d.activity.recent(c.req.param("id"), 100)));
  api.post("/quests/:id/signal", async (c) => {
    const parsed = SignalSchema.safeParse(await readBody(c));
    if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    await d.engine.signal(c.req.param("id"), parsed.data);
    return c.json({ ok: true });
  });
  api.post("/quests/:id/approve", async (c) => {
    await d.engine.approve(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/quests/:id/reject", async (c) => {
    await d.engine.reject(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/quests/:id/answer", async (c) => {
    const text = field(await readBody(c), "text");
    if (text === "") return c.json({ error: "text required" }, 400);
    await d.engine.answer(c.req.param("id"), text);
    return c.json({ ok: true });
  });
  api.post("/quests/:id/feedback", async (c) => {
    const text = field(await readBody(c), "text");
    if (text === "") return c.json({ error: "text required" }, 400);
    await d.engine.feedback(c.req.param("id"), text);
    return c.json({ ok: true });
  });
  api.post("/quests/:id/resume", async (c) => {
    const text = field(await readBody(c), "text");
    if (text === "") return c.json({ error: "text required" }, 400);
    d.engine.resume(c.req.param("id"), text);
    return c.json({ ok: true });
  });
  api.post("/quests/:id/stop", async (c) => {
    await d.engine.stop(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/quests/:id/retry", async (c) => {
    d.engine.reArise(c.req.param("id"), { fromStart: (await readBody(c)).fromStart === true });
    return c.json({ ok: true });
  });
  api.post("/quests/:id/steer", async (c) => {
    const text = field(await readBody(c), "text");
    if (text === "") return c.json({ error: "text required" }, 400);
    await d.engine.steer(c.req.param("id"), text);
    return c.json({ ok: true });
  });
  mountTranscript(api, d);
  mountWorktrees(api, d);
  mountAccounts(api, d.accounts);
  api.post("/stop", (c) => {
    writeFileSync(d.stopFile, String(Date.now()));
    return c.json({ ok: true });
  });
  api.post("/restart", (c) => {
    setTimeout(() => process.kill(process.pid, "SIGUSR2"), 200);
    return c.json({ ok: true });
  });
  api.post("/resume", (c) => {
    rmSync(d.stopFile, { force: true });
    return c.json({ ok: true });
  });
  mountEvents(api, d);
  mountExt(api, {
    engine: d.engine,
    integrations: d.integrations,
    publicUrl: d.publicUrl ?? (() => undefined),
    onChange: d.onRegistryChange,
  });
  mountRegistries(api, { engine: d.engine, onChange: d.onRegistryChange });
  mountRecovery(api, {
    engine: d.engine,
    doctor: d.doctor ?? { stopFile: d.stopFile, startedAt: Date.now(), exists: existsSync },
    ...(d.watchdog === undefined ? {} : { watchdog: d.watchdog }),
  });
  mountScripts(api, d.engine);
  mountWatches(api, d.engine);
  mountOps(api, { engine: d.engine, log: d.log, onChange: d.onRegistryChange });

  app.route("/api", api);

  app.onError((e, c) => {
    if (e instanceof HttpError) {
      const body = e.problems.length > 0 ? { error: e.message, problems: e.problems } : { error: e.message };
      return c.json(body, e.status as ContentfulStatusCode);
    }
    return c.json({ error: e.message }, 500);
  });

  app.get("*", async (c) => {
    if (!d.staticHandler) return c.text("arise daemon", 200);
    const res = await d.staticHandler(new URL(c.req.url).pathname);
    return res ?? c.text("not found", 404);
  });

  return app;
}
