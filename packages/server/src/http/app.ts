import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ProviderAuthPort as AccountsHost, TranscriptPort } from "@arise/sdk/ports";
import type { ModuleHost } from "../app/module-host.js";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { handleHook } from "../app/webhook-router.js";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import type { FileLog } from "../infra/logger.js";
import { accountRoutes } from "./accounts-routes.js";
import { isAllowedOrigin } from "./origin.js";
import { automationRoutes } from "./routes-automation.js";
import { metricsRoutes } from "./routes-metrics.js";
import { opsRoutes } from "./routes-ops.js";
import { packRoutes } from "./routes-packs.js";
import { questViewRoutes } from "./routes-quest-views.js";
import { questRoutes } from "./routes-quests.js";
import { recoveryRoutes } from "./routes-recovery.js";
import { registryRoutes } from "./routes-registry.js";
import { scriptRoutes } from "./routes-scripts.js";
import { systemRoutes } from "./routes-system.js";
import { watchRoutes } from "./routes-watch.js";

export interface HttpDeps {
  engine: QuestService;
  accounts: AccountsHost;
  cdc: ChangeBroadcaster;
  activity: ActivityHub;
  allowedOrigins: string[];
  stopFile: string;
  integrations?: ModuleHost | undefined;
  publicUrl?: () => string | undefined;
  transcript?: TranscriptPort;
  staticHandler?: ((path: string) => Promise<Response | null>) | undefined;
  log?: FileLog | undefined;
  onRegistryChange?: (() => void) | undefined;
  restart?: (() => void) | undefined;
}

const unavailable = () => Promise.reject(new Error("not available in pack tests"));

export function scenarioApi(engine: QuestService, dir: string): (request: Request) => Response | Promise<Response> {
  const app = createApp({
    engine,
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: unavailable,
      oauthStatus: unavailable,
      completeOauth: () => Promise.resolve(),
    },
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: `${dir}/STOP`,
  });
  return (request) => app.fetch(request);
}

export function createApi(d: HttpDeps) {
  const guard = new Hono().use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (!isAllowedOrigin(origin, d.allowedOrigins)) return c.json({ error: "origin not allowed" }, 403);
    if (origin) {
      c.header("access-control-allow-origin", origin);
      c.header("vary", "origin");
      c.header("access-control-allow-headers", "content-type");
      c.header("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    if (c.req.method !== "GET" && c.req.header("content-type") === undefined && c.req.header("content-length") !== undefined) {
      c.req.raw.headers.set("content-type", "application/json");
    }
    return await next();
  });
  return guard
    .route("/", systemRoutes({ stopFile: d.stopFile, cdc: d.cdc, activity: d.activity, restart: d.restart ?? (() => undefined) }))
    .route("/", questRoutes({ engine: d.engine, activity: d.activity }))
    .route("/", questViewRoutes({ engine: d.engine, transcript: d.transcript }))
    .route("/", accountRoutes(d.accounts))
    .route(
      "/",
      automationRoutes({
        engine: d.engine,
        integrations: d.integrations,
        publicUrl: d.publicUrl ?? (() => undefined),
        onChange: d.onRegistryChange,
      }),
    )
    .route("/", registryRoutes({ engine: d.engine, onChange: d.onRegistryChange }))
    .route("/", packRoutes({ engine: d.engine, onChange: d.onRegistryChange, scenarioApi }))
    .route("/", recoveryRoutes({ engine: d.engine }))
    .route("/", scriptRoutes(d.engine))
    .route("/", watchRoutes(d.engine))
    .route("/", opsRoutes({ engine: d.engine, log: d.log, onChange: d.onRegistryChange }))
    .route("/", metricsRoutes(d.engine));
}

export function createRpc(d: HttpDeps) {
  return new Hono().route("/api", createApi(d));
}

export function createApp(d: HttpDeps): Hono {
  const app = new Hono();
  app.post("/hooks/:id", async (c) => {
    const raw = await c.req.text();
    const headers = Object.fromEntries([...c.req.raw.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]));
    const r = await handleHook(d.engine, c.req.param("id"), { headers: headers, raw: raw, query: c.req.query() });
    return c.text(r.body, r.status as ContentfulStatusCode);
  });
  app.route("/", createRpc(d));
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
