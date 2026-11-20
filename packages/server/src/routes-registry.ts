import type { Context, Hono } from "hono";
import { REGISTRY_KINDS, type RegistryKind } from "@arise/core";
import type { Engine } from "./engine.js";
import { deleteEntry, getEntry, HttpError, listEntries, repoOf, saveEntry, setEnabled, targetOf } from "./registry-store.js";
import { testEntry } from "./registry-test.js";

export interface RegistryRouteDeps {
  engine: Engine;
  onChange?: (() => void) | undefined;
}

export async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => ({}));
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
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

function mountKind(api: Hono, d: RegistryRouteDeps, kind: RegistryKind): void {
  const q = (c: Context) => ({ scope: c.req.query("scope"), repo: c.req.query("repo") });
  api.get(`/${kind}`, (c) => c.json(listEntries(d.engine, kind, repoOf(d.engine, q(c).repo))));
  api.get(`/${kind}/:id`, (c) => c.json(getEntry(d.engine, kind, c.req.param("id"), repoOf(d.engine, q(c).repo))));
  api.put(`/${kind}/:id`, async (c) => {
    const t = targetOf(d.engine, q(c).scope, q(c).repo);
    const r = saveEntry(d.engine, kind, c.req.param("id"), await jsonBody(c), t);
    d.onChange?.();
    return c.json({ ok: true, ...r, entry: getEntry(d.engine, kind, r.id, t.repo) });
  });
  api.patch(`/${kind}/:id`, async (c) => {
    const body = await jsonBody(c);
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled (boolean) required");
    const t = targetOf(d.engine, q(c).scope, q(c).repo);
    const r = setEnabled(d.engine, kind, c.req.param("id"), body.enabled, t);
    d.onChange?.();
    return c.json({ ok: true, ...r, entry: getEntry(d.engine, kind, r.id, t.repo) });
  });
  api.delete(`/${kind}/:id`, (c) => {
    const t = targetOf(d.engine, q(c).scope, q(c).repo);
    const r = deleteEntry(d.engine, kind, c.req.param("id"), t);
    d.onChange?.();
    return c.json({ ok: true, ...r });
  });
  api.post(`/${kind}/:id/test`, async (c) =>
    c.json(await testEntry(d.engine, kind, c.req.param("id"), repoOf(d.engine, q(c).repo), await jsonBody(c))),
  );
}

export function mountRegistries(api: Hono, d: RegistryRouteDeps): void {
  mountPipelineRun(api, d);
  for (const kind of REGISTRY_KINDS) mountKind(api, d, kind);
}
