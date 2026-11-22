import { isAbsolute, resolve } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import type { RegistryKind, RegistryValues } from "@arise/core";
import type { QuestService } from "../app/quest-service.js";
import { initConfig } from "../app/init-config.js";
import { migrateConfig } from "../app/migrate-config.js";
import { deleteEntry, getEntry, HttpError, listEntries, repoOf, saveEntry, setEnabled, targetOf } from "../app/registry-store.js";
import {
  type TestContext,
  testAgent,
  testCron,
  testContext,
  testMcp,
  testNotifier,
  testPipeline,
  testPlain,
  testRuntime,
  testWebhookEntry,
  testSkill,
  testTool,
} from "../app/registry-test.js";
import { validateRequest } from "../app/registry-validate.js";
import { schemaDocuments } from "../app/schema-files.js";
import { optionalText, record, requiredText, scopeQuery, valid } from "./validate.js";

export interface RegistryRouteDeps {
  engine: QuestService;
  onChange?: (() => void) | undefined;
}

const idParam = z.object({ id: z.string() });
const repoQuery = z.object({ repo: z.string().optional() });
const toggleBody = z.object({
  enabled: z.boolean({ required_error: "enabled (boolean) required", invalid_type_error: "enabled (boolean) required" }),
});
const runBody = z.object({ repo: requiredText("repo"), prompt: requiredText("prompt"), facts: record.optional() });
const migrateBody = z.object({ scope: optionalText, repo: optionalText, write: z.boolean().optional() });
const validateBody = z.object({ path: optionalText, scope: optionalText, repo: optionalText });
const initBody = z.object({ path: optionalText, scope: optionalText, repo: optionalText });

function present(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function initDir(engine: QuestService, path: string | undefined, scope: string | undefined, repo: string | undefined): string {
  if (path === undefined) return targetOf(engine, scope, repo).dir;
  if (isAbsolute(path)) return path;
  return resolve(engine.home ?? process.cwd(), path);
}

export function kindListRoute<Route extends string>(d: RegistryRouteDeps, kind: RegistryKind, route: Route) {
  return new Hono().get(`/${route}`, valid("query", repoQuery), (c) =>
    c.json(listEntries(d.engine, kind, repoOf(d.engine, c.req.valid("query").repo))),
  );
}

export function kindRoutes<Route extends string>(d: RegistryRouteDeps, kind: RegistryKind, route: Route) {
  const { engine } = d;
  return new Hono()
    .get(`/${route}/:id`, valid("param", idParam), valid("query", repoQuery), (c) =>
      c.json(getEntry(engine, kind, c.req.valid("param").id, repoOf(engine, c.req.valid("query").repo))),
    )
    .put(`/${route}/:id`, valid("param", idParam), valid("query", scopeQuery), valid("json", record), (c) => {
      const q = c.req.valid("query");
      const t = targetOf(engine, q.scope, q.repo);
      const r = saveEntry(engine, { kind, id: c.req.valid("param").id, target: t }, c.req.valid("json"));
      d.onChange?.();
      return c.json({ ok: true, ...r, entry: getEntry(engine, kind, r.id, t.repo) });
    })
    .patch(`/${route}/:id`, valid("param", idParam), valid("query", scopeQuery), valid("json", toggleBody), (c) => {
      const q = c.req.valid("query");
      const t = targetOf(engine, q.scope, q.repo);
      const r = setEnabled(engine, { kind, id: c.req.valid("param").id, target: t }, c.req.valid("json").enabled);
      d.onChange?.();
      return c.json({ ok: true, ...r, entry: getEntry(engine, kind, r.id, t.repo) });
    })
    .delete(`/${route}/:id`, valid("param", idParam), valid("query", scopeQuery), (c) => {
      const q = c.req.valid("query");
      const r = deleteEntry(engine, kind, c.req.valid("param").id, targetOf(engine, q.scope, q.repo));
      d.onChange?.();
      return c.json({ ok: true, ...r });
    });
}

export function kindTestRoute<Route extends string, Kind extends RegistryKind, Result>(
  d: RegistryRouteDeps,
  kind: Kind,
  route: Route,
  run: (ctx: TestContext<RegistryValues[Kind]>) => Result | Promise<Result>,
) {
  return new Hono().post(`/${route}/:id/test`, valid("param", idParam), valid("query", repoQuery), valid("json", record), async (c) => {
    const ctx = testContext(d.engine, kind, {
      id: c.req.valid("param").id,
      repo: repoOf(d.engine, c.req.valid("query").repo),
      body: c.req.valid("json"),
    });
    return c.json(await run(ctx));
  });
}

function configToolRoutes(d: RegistryRouteDeps) {
  const { engine } = d;
  return new Hono()
    .post("/migrate-config", valid("json", migrateBody), (c) => {
      const body = c.req.valid("json");
      const result = migrateConfig(targetOf(engine, body.scope, body.repo).dir, body.write === true);
      if (result.written) {
        engine.reloadAll();
        d.onChange?.();
      }
      return c.json(result);
    })
    .post("/registry/validate", valid("json", validateBody), (c) => {
      const body = c.req.valid("json");
      const path = present(body.path);
      const scope = present(body.scope);
      const repo = present(body.repo);
      return c.json(
        validateRequest(engine, {
          ...(path === undefined ? {} : { path }),
          ...(scope === undefined ? {} : { scope }),
          ...(repo === undefined ? {} : { repo }),
        }),
      );
    })
    .get("/registry/schemas", (c) => c.json(schemaDocuments(engine)))
    .get("/registry/schemas/:concept", (c) => {
      const schema = schemaDocuments(engine)[c.req.param("concept")];
      if (schema === undefined) throw new HttpError(404, `unknown schema ${c.req.param("concept")}`);
      return c.json(schema);
    })
    .post("/registry/init", valid("json", initBody), (c) => {
      const body = c.req.valid("json");
      const dir = initDir(engine, present(body.path), present(body.scope), present(body.repo));
      const result = initConfig(engine, dir);
      d.onChange?.();
      return c.json(result);
    });
}

export function registryRoutes(d: RegistryRouteDeps) {
  return new Hono()
    .route("/", configToolRoutes(d))
    .post("/pipelines/:id/run", valid("json", runBody), async (c) => {
      const body = c.req.valid("json");
      const id = await d.engine.commands.start(body.repo, body.prompt, {
        pipeline: c.req.param("id"),
        ...(body.facts === undefined ? {} : { facts: body.facts }),
      });
      return c.json({ id });
    })
    .route("/", kindListRoute(d, "agents", "agents"))
    .route("/", kindRoutes(d, "agents", "agents"))
    .route("/", kindTestRoute(d, "agents", "agents", testAgent))
    .route("/", kindListRoute(d, "agents", "bots"))
    .route("/", kindRoutes(d, "agents", "bots"))
    .route("/", kindTestRoute(d, "agents", "bots", testAgent))
    .route("/", kindListRoute(d, "skills", "skills"))
    .route("/", kindRoutes(d, "skills", "skills"))
    .route("/", kindTestRoute(d, "skills", "skills", testSkill))
    .route("/", kindListRoute(d, "tools", "tools"))
    .route("/", kindRoutes(d, "tools", "tools"))
    .route("/", kindTestRoute(d, "tools", "tools", testTool))
    .route("/", kindListRoute(d, "mcps", "mcps"))
    .route("/", kindRoutes(d, "mcps", "mcps"))
    .route("/", kindTestRoute(d, "mcps", "mcps", testMcp))
    .route("/", kindListRoute(d, "pipelines", "pipelines"))
    .route("/", kindRoutes(d, "pipelines", "pipelines"))
    .route("/", kindTestRoute(d, "pipelines", "pipelines", testPipeline))
    .route("/", kindRoutes(d, "cron", "cron"))
    .route("/", kindTestRoute(d, "cron", "cron", testCron))
    .route("/", kindRoutes(d, "webhooks", "webhooks"))
    .post("/webhooks/:id/validate", valid("param", idParam), valid("query", repoQuery), (c) =>
      c.json(
        testWebhookEntry(
          testContext(d.engine, "webhooks", { id: c.req.valid("param").id, repo: repoOf(d.engine, c.req.valid("query").repo), body: {} }),
        ),
      ),
    )
    .route("/", kindListRoute(d, "notifiers", "notifiers"))
    .route("/", kindRoutes(d, "notifiers", "notifiers"))
    .route("/", kindTestRoute(d, "notifiers", "notifiers", testNotifier))
    .route("/", kindListRoute(d, "channels", "channels"))
    .route("/", kindRoutes(d, "channels", "channels"))
    .route("/", kindTestRoute(d, "channels", "channels", testNotifier))
    .route("/", kindListRoute(d, "runtimes", "runtimes"))
    .route("/", kindRoutes(d, "runtimes", "runtimes"))
    .route("/", kindTestRoute(d, "runtimes", "runtimes", testRuntime))
    .route("/", kindListRoute(d, "triggers", "triggers"))
    .route("/", kindRoutes(d, "triggers", "triggers"))
    .route("/", kindTestRoute(d, "triggers", "triggers", testPlain));
}
