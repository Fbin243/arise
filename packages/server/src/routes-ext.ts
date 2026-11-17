import type { Context, Hono } from "hono";
import { type RunRecord, type Webhook, parseSchedule, nextRuns } from "@arise/core";
import type { Engine } from "./engine.js";
import { cronEntries, findCron } from "./cron-jobs.js";
import type { ExtensionHost } from "./extension-host.js";
import { HttpError, targetOf } from "./registry-store.js";
import { jsonBody } from "./routes-registry.js";
import { updateExtensionConfig } from "./settings.js";
import { deliveries, handleHook, resolveWebhook } from "./webhook-router.js";

export interface ExtRouteDeps {
  engine: Engine;
  extensions: ExtensionHost | undefined;
  publicUrl: () => string | undefined;
  onChange?: () => void;
}

function hostOf(d: ExtRouteDeps): ExtensionHost {
  if (d.extensions === undefined) throw new HttpError(503, "extensions unavailable");
  return d.extensions;
}

function setOf(d: ExtRouteDeps, c: Context) {
  const ref = c.req.query("repo");
  return ref === undefined || ref === "" ? d.engine.baseSet : d.engine.repoByRef(ref).set;
}

async function applyChange(d: ExtRouteDeps): Promise<string[]> {
  const problems = d.engine.reloadAll();
  await d.engine.reconcileExtensions();
  d.onChange?.();
  return problems;
}

function mountExtensions(api: Hono, d: ExtRouteDeps): void {
  api.get("/extensions", (c) => {
    const host = hostOf(d);
    const set = setOf(d, c);
    return c.json({ items: set.list.map((e) => host.view(e)) });
  });
  api.get("/extensions/:id", (c) => {
    const ext = setOf(d, c).get(c.req.param("id"));
    if (ext === undefined) throw new HttpError(404, `unknown extension ${c.req.param("id")}`);
    return c.json(hostOf(d).view(ext));
  });
  api.patch("/extensions/:id", async (c) => {
    const body = await jsonBody(c);
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled (boolean) required");
    const t = targetOf(d.engine, c.req.query("scope"), c.req.query("repo"));
    const id = c.req.param("id");
    updateExtensionConfig(t, id, (cur) => ({ ...cur, enabled: body.enabled }));
    const reloadProblems = await applyChange(d);
    const ext = setOf(d, c).get(id);
    return c.json({ ok: true, reloadProblems, extension: ext === undefined ? null : hostOf(d).view(ext) });
  });
  api.put("/extensions/:id/config", async (c) => {
    const body = await jsonBody(c);
    const value = body.value;
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "value (object) required");
    const id = c.req.param("id");
    const known = setOf(d, c).get(id);
    const schema = known?.def?.configSchema;
    if (schema !== undefined) {
      const parsed = schema.safeParse(value);
      if (!parsed.success)
        throw new HttpError(
          422,
          "config validation failed",
          parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
        );
    }
    const t = targetOf(d.engine, c.req.query("scope"), c.req.query("repo"));
    updateExtensionConfig(t, id, (cur) => ({
      ...(value as Record<string, unknown>),
      ...(cur.enabled === undefined ? {} : { enabled: cur.enabled }),
    }));
    const reloadProblems = await applyChange(d);
    const ext = setOf(d, c).get(id);
    return c.json({ ok: true, reloadProblems, extension: ext === undefined ? null : hostOf(d).view(ext) });
  });
}

function runView(r: RunRecord | undefined) {
  return r ?? null;
}

function cronView(d: ExtRouteDeps) {
  const svc = d.engine.cron;
  const now = Date.now();
  const items = cronEntries(d.engine).map(({ job, source, path, repoName, problems }) => {
    const parsed = job.scheduleText === undefined ? undefined : parseSchedule(job.scheduleText, job.timezone);
    return {
      key: job.key,
      id: job.id,
      repoId: job.repoId ?? null,
      repoName,
      source,
      path,
      schedule: job.scheduleText ?? null,
      timezone: job.timezone ?? null,
      enabled: job.enabled,
      concurrency: job.concurrency,
      catchUp: job.catchUp,
      action: job.action,
      temp: null,
      running: svc.isRunning(job.key),
      nextRunAt: svc.nextRunAt(job),
      upcoming: parsed?.ok ? nextRuns(parsed.schedule, 3, now) : [],
      lastRun: runView(svc.lastRun(job.key)),
      problems,
    };
  });
  const temps = svc.tempJobs().map((job) => ({
    key: job.key,
    id: job.id,
    repoId: null,
    repoName: null,
    source: "quest",
    path: "",
    schedule: job.scheduleText ?? null,
    timezone: null,
    enabled: true,
    concurrency: job.concurrency,
    catchUp: false,
    action: job.action,
    temp: job.temp ?? null,
    running: svc.isRunning(job.key),
    nextRunAt: svc.nextRunAt(job),
    upcoming: [],
    lastRun: runView(svc.lastRun(job.key)),
    problems: [],
  }));
  return { items: [...items, ...temps] };
}

function mountCron(api: Hono, d: ExtRouteDeps): void {
  const find = (ref: string) => {
    const job = findCron(d.engine, ref);
    if (job === undefined) throw new HttpError(404, `unknown cron job ${ref}`);
    return job;
  };
  api.get("/cron", (c) => c.json(cronView(d)));
  api.post("/cron/:id/run", async (c) => {
    const job = find(c.req.param("id"));
    const { runId, done } = d.engine.cron.trigger(job, "manual");
    const settled = await Promise.race([done, new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
    return c.json({ ok: true, runId, run: settled ?? d.engine.cron.runs(job.key, 1).find((r) => r.id === runId) ?? null });
  });
  api.get("/cron/:id/runs", (c) => {
    const job = find(c.req.param("id"));
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    return c.json({ key: job.key, runs: d.engine.cron.runs(job.key, limit) });
  });
}

function verifyLabel(v: Webhook["verify"]): string | null {
  if (v === undefined) return null;
  return "kind" in v ? `${v.kind} ${v.header}` : v.provider;
}

function webhookViews(d: ExtRouteDeps) {
  const base = d.publicUrl();
  const out = [];
  const entries = [
    ...[...d.engine.baseRegistries.webhooks.values()].map((e) => ({ e, repo: null as string | null, problems: d.engine.baseProblems })),
    ...[...d.engine.repos.values()].flatMap((rt) =>
      [...rt.pipeline.registries.webhooks.values()]
        .filter((e) => e.source === "project")
        .map((e) => ({ e, repo: rt.name, problems: rt.problems })),
    ),
  ];
  for (const { e, repo, problems } of entries) {
    const w = e.value;
    const last = deliveries(d.engine, w.id, 1)[0];
    out.push({
      id: w.id,
      source: e.source,
      path: e.path,
      repo,
      enabled: w.enabled,
      description: w.description,
      route: `/hooks/${w.id}`,
      url: base === undefined ? null : `${base.replace(/\/$/, "")}/hooks/${w.id}`,
      secretEnv: w.secret ?? null,
      secretSet: w.secret === undefined ? false : (process.env[w.secret] ?? "") !== "",
      verify: verifyLabel(w.verify),
      parser: w.parser ?? null,
      filter: w.filter,
      actions: w.actions,
      lastDelivery: last ?? null,
      problems: problems.filter((p) => p.startsWith(`webhook ${w.id}:`)),
    });
  }
  return out;
}

function mountWebhooks(api: Hono, d: ExtRouteDeps): void {
  api.get("/webhooks", (c) => c.json({ items: webhookViews(d) }));
  api.get("/webhooks/:id/deliveries", (c) => {
    if (resolveWebhook(d.engine, c.req.param("id")) === undefined) throw new HttpError(404, "unknown webhook");
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    return c.json({ deliveries: deliveries(d.engine, c.req.param("id"), limit) });
  });
  api.post("/webhooks/:id/test", async (c) => {
    const body = await jsonBody(c);
    const payload = body.payload ?? {};
    const headers = Object.fromEntries(
      Object.entries(typeof body.headers === "object" && body.headers !== null ? body.headers : {}).map(([k, v]) => [
        k.toLowerCase(),
        String(v),
      ]),
    );
    const r = await handleHook(d.engine, c.req.param("id"), headers, JSON.stringify(payload), { skipVerify: true });
    if (r.status === 404) throw new HttpError(404, "unknown webhook");
    return c.json({ ok: r.status < 300, ...r });
  });
}

export function mountExt(api: Hono, d: ExtRouteDeps): void {
  mountExtensions(api, d);
  mountCron(api, d);
  mountWebhooks(api, d);
}
