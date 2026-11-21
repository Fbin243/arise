import { isAbsolute, resolve } from "node:path";
import type { Context, Hono } from "hono";
import { REGISTRY_KINDS, type RegistryKind } from "@arise/core";
import { readJsonRecord } from "./read-json.js";
import type { Engine } from "./engine.js";
import { initConfig } from "./init-config.js";
import { migrateConfig } from "./migrate-config.js";
import { deleteEntry, getEntry, HttpError, listEntries, repoOf, saveEntry, setEnabled, targetOf } from "./registry-store.js";
import { testEntry } from "./registry-test.js";
import { validateRequest } from "./registry-validate.js";
import { schemaDocuments } from "./schema-files.js";

export interface RegistryRouteDeps {
  engine: Engine;
  onChange?: (() => void) | undefined;
}

export async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  return await readJsonRecord(c.req.json());
}

function bodyString(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  return typeof v === "string" ? v.trim() : "";
}

function mountPipelineRun(api: Hono, d: RegistryRouteDeps): void {
  api.post("/pipelines/:id/run", async (c) => {
    const body = await jsonBody(c);
    const repo = bodyString(body, "repo");
    const prompt = bodyString(body, "prompt");
    if (repo === "") throw new HttpError(400, "repo required");
    if (prompt === "") throw new HttpError(400, "prompt required");
    const facts =
      typeof body.facts === "object" && body.facts !== null && !Array.isArray(body.facts)
        ? (body.facts as Record<string, unknown>)
        : undefined;
    const id = await d.engine.quest(repo, prompt, { pipeline: c.req.param("id"), ...(facts === undefined ? {} : { facts }) });
    return c.json({ id });
  });
}

function mountKind(api: Hono, d: RegistryRouteDeps, kind: RegistryKind, route: string = kind): void {
  const q = (c: Context) => ({ scope: c.req.query("scope"), repo: c.req.query("repo") });
  api.get(`/${route}`, (c) => c.json(listEntries(d.engine, kind, repoOf(d.engine, q(c).repo))));
  api.get(`/${route}/:id`, (c) => c.json(getEntry(d.engine, kind, c.req.param("id"), repoOf(d.engine, q(c).repo))));
  api.put(`/${route}/:id`, async (c) => {
    const t = targetOf(d.engine, q(c).scope, q(c).repo);
    const r = saveEntry(d.engine, kind, c.req.param("id"), await jsonBody(c), t);
    d.onChange?.();
    return c.json({ ok: true, ...r, entry: getEntry(d.engine, kind, r.id, t.repo) });
  });
  api.patch(`/${route}/:id`, async (c) => {
    const body = await jsonBody(c);
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled (boolean) required");
    const t = targetOf(d.engine, q(c).scope, q(c).repo);
    const r = setEnabled(d.engine, kind, c.req.param("id"), body.enabled, t);
    d.onChange?.();
    return c.json({ ok: true, ...r, entry: getEntry(d.engine, kind, r.id, t.repo) });
  });
  api.delete(`/${route}/:id`, (c) => {
    const t = targetOf(d.engine, q(c).scope, q(c).repo);
    const r = deleteEntry(d.engine, kind, c.req.param("id"), t);
    d.onChange?.();
    return c.json({ ok: true, ...r });
  });
  api.post(`/${route}/:id/test`, async (c) =>
    c.json(await testEntry(d.engine, kind, c.req.param("id"), repoOf(d.engine, q(c).repo), await jsonBody(c))),
  );
}

function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = bodyString(body, key);
  return value === "" ? undefined : value;
}

function initDir(engine: Engine, path: string | undefined, scope: string | undefined, repo: string | undefined): string {
  if (path === undefined) return targetOf(engine, scope, repo).dir;
  if (isAbsolute(path)) return path;
  return resolve(engine.home ?? process.cwd(), path);
}

function mountConfigTools(api: Hono, d: RegistryRouteDeps): void {
  api.post("/migrate-config", async (c) => {
    const body = await jsonBody(c);
    const target = targetOf(d.engine, bodyString(body, "scope"), bodyString(body, "repo"));
    const result = migrateConfig(target.dir, body.write === true);
    if (result.written) {
      d.engine.reloadAll();
      d.onChange?.();
    }
    return c.json(result);
  });
  api.post("/registry/validate", async (c) => {
    const body = await jsonBody(c);
    const path = optionalString(body, "path");
    const scope = optionalString(body, "scope");
    const repo = optionalString(body, "repo");
    return c.json(
      validateRequest(d.engine, {
        ...(path === undefined ? {} : { path }),
        ...(scope === undefined ? {} : { scope }),
        ...(repo === undefined ? {} : { repo }),
      }),
    );
  });
  api.get("/registry/schemas", (c) => c.json(schemaDocuments(d.engine)));
  api.get("/registry/schemas/:concept", (c) => {
    const schema = schemaDocuments(d.engine)[c.req.param("concept")];
    if (schema === undefined) throw new HttpError(404, `unknown schema ${c.req.param("concept")}`);
    return c.json(schema);
  });
  api.post("/registry/init", async (c) => {
    const body = await jsonBody(c);
    const path = optionalString(body, "path");
    const dir = initDir(d.engine, path, optionalString(body, "scope"), optionalString(body, "repo"));
    const result = initConfig(d.engine, dir);
    d.onChange?.();
    return c.json(result);
  });
}

export function mountRegistries(api: Hono, d: RegistryRouteDeps): void {
  mountConfigTools(api, d);
  mountPipelineRun(api, d);
  for (const kind of REGISTRY_KINDS) {
    if (kind !== "watchers") mountKind(api, d, kind);
  }
  mountKind(api, d, "agents", "bots");
}
