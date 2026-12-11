import { dirname } from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ProviderAuthPort as AccountsHost, RuntimeFormsPort, TranscriptPort, TranscriptPagesPort } from "@arise/sdk/ports";
import type { ModuleHost } from "../app/module-host.js";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { ApiAuth, apiAccess } from "./auth.js";
import { HostAllowlist, hostGuard } from "./host-guard.js";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import type { FileLog } from "../infra/logger.js";
import type { Identity } from "../upgrade/identity.js";
import { processIdentity } from "../upgrade/runtime.js";
import { UpgradeService } from "../upgrade/service.js";
import type { UpgradeBootControl } from "../upgrade/boot-control.js";
import type { UpgradeCoordinator } from "../upgrade/coordinator.js";
import { maintenanceGuard } from "./maintenance.js";
import { upgradeRoutes } from "./routes-upgrade.js";
import { upgradeOperationRoutes } from "./routes-upgrade-operations.js";
import { upgradeControlRoutes } from "./routes-upgrade-control.js";
import { desktopUpgradeRoutes } from "./routes-desktop-upgrade.js";
import { accountRoutes } from "./accounts-routes.js";
import { modelPricesRoutes } from "./model-prices-routes.js";
import { automationRoutes } from "./routes-automation.js";
import { definitionRoutes } from "./routes-definitions.js";
import { metricsRoutes } from "./routes-metrics.js";
import { opsRoutes } from "./routes-ops.js";
import { packRoutes } from "./routes-packs.js";
import { questViewRoutes } from "./routes-quest-views.js";
import { chatRoutes } from "./routes-chats.js";
import { questRoutes } from "./routes-quests.js";
import { recoveryRoutes } from "./routes-recovery.js";
import { registryRoutes } from "./routes-registry.js";
import { guardrailRoutes } from "./routes-guardrails.js";
import { scriptRoutes } from "./routes-scripts.js";
import { systemRoutes } from "./routes-system.js";
import { watchRoutes } from "./routes-watch.js";
import { questPageRoutes } from "./routes-quest-pages.js";
import { transcriptPageRoutes } from "./routes-transcript-pages.js";
import { workdirRoutes } from "./routes-workdir.js";
import type { ProcessJanitor } from "../infra/process-janitor.js";
import { janitorRoutes } from "./routes-janitor.js";
import { janitorEventRoutes } from "./routes-janitor-events.js";

export interface HttpDeps {
  auth: ApiAuth;
  engine: QuestService;
  accounts: AccountsHost;
  cdc: ChangeBroadcaster;
  activity: ActivityHub;
  allowedOrigins: string[];
  hosts?: HostAllowlist | undefined;
  stopFile: string;
  integrations?: ModuleHost | undefined;
  publicUrl?: () => string | undefined;
  transcript?: TranscriptPort;
  transcriptPages?: TranscriptPagesPort;
  forms?: RuntimeFormsPort;
  staticHandler?: ((path: string) => Promise<Response | null>) | undefined;
  log?: FileLog | undefined;
  onRegistryChange?: (() => void) | undefined;
  restart?: (() => void) | undefined;
  identity?: (() => Identity) | undefined;
  upgrade?: UpgradeService | undefined;
  upgradeCoordinator?: UpgradeCoordinator | undefined;
  upgradeControl?: UpgradeBootControl | undefined;
  janitor?: ProcessJanitor | undefined;
}

const unavailable = () => Promise.reject(new Error("not available in pack tests"));

export function scenarioApi(engine: QuestService, dir: string): (request: Request) => Response | Promise<Response> {
  const token = crypto.randomUUID();
  engine.secrets.set("ARISE_API_TOKEN", token);
  const app = createApp({
    auth: new ApiAuth(token),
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

function defaultUpgrade(d: HttpDeps): UpgradeService {
  return new UpgradeService({
    engine: d.engine,
    home: dirname(d.stopFile),
    identity: d.identity ?? (() => processIdentity()),
    enabled: false,
    drainMs: 300_000,
    activity: () => ({ running: 0, queued: 0, jobs: 0 }),
  });
}

export function createApi(d: HttpDeps) {
  const upgrade = d.upgrade ?? defaultUpgrade(d);
  const guard = new Hono().use("*", apiAccess(d)).use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin) {
      c.header("access-control-allow-origin", origin);
      c.header("vary", "origin");
      c.header("access-control-allow-headers", "content-type,authorization");
      c.header("access-control-allow-credentials", "true");
      c.header("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    if (c.req.method !== "GET" && c.req.header("content-type") === undefined && c.req.header("content-length") !== undefined) {
      c.req.raw.headers.set("content-type", "application/json");
    }
    return await next();
  });
  return guard
    .use(
      "*",
      maintenanceGuard(() => d.engine.maintenance),
    )
    .post("/dashboard/login", (c) => {
      if (!d.auth.bearer(c.req.header("authorization"))) return c.json({ error: "API authentication required" }, 401);
      c.header("cache-control", "no-store");
      return c.json({ path: `/auth?token=${d.auth.loginCode()}` });
    })
    .post("/dashboard/logout", (c) => {
      c.header("cache-control", "no-store");
      c.header("set-cookie", d.auth.logout(c.req.header("cookie")));
      return c.json({ ok: true });
    })
    .route(
      "/",
      systemRoutes({
        stopFile: d.stopFile,
        cdc: d.cdc,
        activity: d.activity,
        restart: d.restart ?? (() => undefined),
        identity: d.identity ?? (() => processIdentity()),
        janitor: d.janitor,
      }),
    )
    .route("/", janitorRoutes(d.janitor))
    .route("/", janitorEventRoutes(d.janitor))
    .route("/", upgradeRoutes(upgrade, d.upgradeCoordinator))
    .route("/", upgradeOperationRoutes(d.upgradeCoordinator))
    .route("/", upgradeControlRoutes(d.upgradeControl))
    .route(
      "/",
      desktopUpgradeRoutes({
        home: dirname(d.stopFile),
        gate: d.engine.maintenance,
        identity: d.identity ?? (() => processIdentity()),
        auth: d.auth,
      }),
    )
    .route("/", questRoutes({ engine: d.engine, activity: d.activity }))
    .route("/", questPageRoutes(d.engine, d.engine.queries.pendingForms))
    .route(
      "/",
      transcriptPageRoutes({
        engine: d.engine,
        transcriptPages: d.transcriptPages,
        ownsSession: (questId, sessionId) => d.engine.store.agentSessions.owns(sessionId, questId),
      }),
    )
    .route("/", questViewRoutes({ engine: d.engine, transcript: d.transcript, forms: d.forms }))
    .route("/", chatRoutes({ engine: d.engine, transcript: d.transcript }))
    .route("/", workdirRoutes(d.engine))
    .route("/", accountRoutes(d.accounts))
    .route("/", modelPricesRoutes(d.engine.store.catalogs))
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
    .route("/", definitionRoutes({ engine: d.engine, onChange: d.onRegistryChange }))
    .route("/", packRoutes({ engine: d.engine, onChange: d.onRegistryChange, scenarioApi }))
    .route("/", recoveryRoutes({ engine: d.engine }))
    .route("/", scriptRoutes(d.engine))
    .route("/", guardrailRoutes(d.engine))
    .route("/", watchRoutes(d.engine))
    .route("/", opsRoutes({ engine: d.engine, log: d.log, onChange: d.onRegistryChange }))
    .route("/", metricsRoutes(d.engine));
}

export function createRpc(d: HttpDeps) {
  return new Hono().route("/api", createApi(d));
}

export function createApp(d: HttpDeps): Hono {
  const app = new Hono();
  app.use("*", hostGuard(d.hosts ?? new HostAllowlist()));
  app.use("*", async (c, next) => {
    if (["cf-connecting-ip", "cf-ray", "cf-visitor"].some((name) => c.req.header(name) !== undefined)) {
      return c.json({ error: "tunneled requests are forbidden" }, 403);
    }
    c.header("referrer-policy", "no-referrer");
    return await next();
  });
  app.get("/auth", (c) => {
    c.header("cache-control", "no-store");
    const cookie = d.auth.login(c.req.query("token") ?? "");
    if (cookie === undefined) return c.json({ error: "invalid or expired login code" }, 401);
    c.header("set-cookie", cookie);
    return c.redirect("/");
  });
  app.route("/", createRpc(d));
  app.onError((e, c) => {
    if (e instanceof HttpError) {
      const body = e.problems.length > 0 ? { error: e.message, problems: e.problems } : { error: e.message };
      return c.json(body, e.status as ContentfulStatusCode);
    }
    if (e instanceof HTTPException && e.status === 400) return c.json({ error: e.message }, 400);
    return c.json({ error: e.message }, 500);
  });
  app.get("*", async (c) => {
    const path = new URL(c.req.url).pathname;
    if (c.req.method === "GET" && path.startsWith("/api/")) return c.json({ error: "not found" }, 404);
    if (!d.staticHandler) return c.text("arise daemon", 200);
    const res = await d.staticHandler(path);
    return res ?? c.text("not found", 404);
  });
  return app;
}
