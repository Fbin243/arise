import { Hono } from "hono";
import { z } from "zod";
import { type RunRecord, type Webhook, expandSecret, isScriptRef, nextRuns, parseSchedule } from "@arise/core";
import { registryWarnings } from "../app/registry-warnings.js";
import type { QuestService } from "../app/quest-service.js";
import { cronEntries, findCron } from "../app/cron-jobs.js";
import type { ModuleHost } from "../app/module-host.js";
import { integrationView } from "../app/integration-view.js";
import { HttpError, listEntries, repoOf, targetOf } from "../app/registry-store.js";
import { dropPackEnabled, updateIntegrationConfig } from "../app/settings.js";
import { deliveries, handleHook, resolveWebhook } from "../app/webhook-router.js";
import { triggerRoutes } from "./routes-triggers.js";
import { record, valid } from "./validate.js";

export interface ExtRouteDeps {
  engine: QuestService;
  integrations: ModuleHost | undefined;
  publicUrl: () => string | undefined;
  onChange?: (() => void) | undefined;
}

const repoQuery = z.object({ repo: z.string().optional() });
const targetQuery = z.object({ scope: z.string().optional(), repo: z.string().optional() });
const toggleBody = z.object({
  enabled: z.boolean({ error: "enabled (boolean) required" }),
});
const configBody = z.object({ value: z.unknown() });
const limitQuery = z.object({ limit: z.string().optional() });
const testBody = z.object({ payload: z.unknown().optional(), headers: z.record(z.string(), z.unknown()).optional() });

function limitOf(v: string | undefined): number {
  return Math.min(Math.max(Number(v ?? 50) || 50, 1), 500);
}

function hostOf(d: ExtRouteDeps): ModuleHost {
  if (d.integrations === undefined) throw new HttpError(503, "integrations unavailable");
  return d.integrations;
}

function setOf(d: ExtRouteDeps, ref: string | undefined) {
  return ref === undefined || ref === "" ? d.engine.config.baseSet : d.engine.config.repoByRef(ref).set;
}

async function applyChange(d: ExtRouteDeps): Promise<string[]> {
  const problems = d.engine.reloadAll();
  await d.engine.reconcileIntegrations();
  d.onChange?.();
  return problems;
}

function integrationRoutes(d: ExtRouteDeps) {
  const viewIn = (repo: string | undefined, ext: Parameters<ModuleHost["view"]>[0]) =>
    integrationView(d.engine, repo === undefined || repo === "" ? undefined : d.engine.config.repoByRef(repo), hostOf(d).view(ext));
  const requireIntegration = (id: string, repo: string | undefined) => {
    const ext = setOf(d, repo).get(id);
    if (ext === undefined) throw new HttpError(404, `unknown integration ${id}`);
    return ext;
  };
  const view = (id: string, repo: string | undefined) => {
    const ext = setOf(d, repo).get(id);
    return ext === undefined ? null : viewIn(repo, ext);
  };
  return new Hono()
    .get("/integrations", valid("query", repoQuery), (c) => {
      const repo = c.req.valid("query").repo;
      return c.json({ items: setOf(d, repo).list.map((e) => viewIn(repo, e)) });
    })
    .get("/integrations/:id", valid("query", repoQuery), (c) => {
      const repo = c.req.valid("query").repo;
      return c.json(viewIn(repo, requireIntegration(c.req.param("id"), repo)));
    })
    .patch("/integrations/:id", valid("query", targetQuery), valid("json", toggleBody), async (c) => {
      const q = c.req.valid("query");
      const { enabled } = c.req.valid("json");
      const id = c.req.param("id");
      const target = targetOf(d.engine, q.scope, q.repo);
      const ext = requireIntegration(id, q.repo);
      updateIntegrationConfig(target, id, (cur) => ({ ...cur, enabled }));
      const owned = d.engine.config.basePacks.find((pack) => pack.tier === "builtin" && pack.dir === ext.dir);
      if (owned !== undefined) dropPackEnabled(target, owned.id);
      const reloadProblems = await applyChange(d);
      return c.json({ ok: true, reloadProblems, integration: view(id, q.repo) });
    })
    .put("/integrations/:id/config", valid("query", targetQuery), valid("json", configBody), async (c) => {
      const q = c.req.valid("query");
      const parsedBody = record.safeParse(c.req.valid("json").value);
      if (!parsedBody.success) throw new HttpError(400, "value (object) required");
      const value = parsedBody.data;
      const id = c.req.param("id");
      const schema = setOf(d, q.repo).get(id)?.def?.configSchema;
      if (schema !== undefined) {
        const parsed = schema.safeParse(value);
        if (!parsed.success)
          throw new HttpError(
            422,
            "config validation failed",
            parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
          );
      }
      updateIntegrationConfig(targetOf(d.engine, q.scope, q.repo), id, (cur) => ({
        ...value,
        ...(cur["enabled"] === undefined ? {} : { enabled: cur["enabled"] }),
      }));
      const reloadProblems = await applyChange(d);
      return c.json({ ok: true, reloadProblems, integration: view(id, q.repo) });
    });
}

const none: string[] = [];

function runView(r: RunRecord | undefined) {
  return r ?? null;
}

function cronView(d: ExtRouteDeps) {
  const svc = d.engine.automation.cron;
  const now = Date.now();
  const items = cronEntries(d.engine.config).map(({ job, source, path, repoName, problems, warnings }) => {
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
      deliver: job.deliver,
      then: job.then,
      temp: null,
      template: job.template,
      running: svc.isRunning(job.key),
      nextRunAt: svc.nextRunAt(job),
      upcoming: parsed?.ok ? nextRuns(parsed.schedule, 3, now) : [],
      lastRun: runView(svc.lastRun(job.key)),
      problems,
      warnings,
    };
  });
  const temps = d.engine.automation.watches.records.list().flatMap((inst) => {
    if (inst.questId === null) return [];
    return [
      {
        key: inst.key ?? inst.id,
        id: inst.watcherId,
        repoId: null,
        repoName: null,
        source: "quest",
        path: "",
        schedule: `every ${String(inst.everyMs)}ms`,
        timezone: null,
        enabled: inst.status === "active",
        concurrency: "skip",
        catchUp: false,
        deliver: inst.deliver ?? [],
        then: { uses: "watch.run", with: inst.params },
        temp: { questId: inst.questId, stepId: inst.key ?? inst.id },
        template: false,
        running: d.engine.automation.watches.isRunning(inst.id),
        nextRunAt: inst.lastRunAt === null ? now : inst.lastRunAt + inst.everyMs,
        upcoming: [],
        lastRun: null,
        problems: none,
        warnings: none,
      },
    ];
  });
  return { items: [...items, ...temps] };
}

function verifyLabel(w: Webhook): string | null {
  const v = w.verify;
  if (v === undefined) return w.signature ?? null;
  return "kind" in v ? `${v.kind} ${v.header}` : v.provider;
}

interface WebhookRow {
  id: string;
  source: string;
  path: string;
  repo: string | null;
  enabled: boolean;
  description: string;
  route: string;
  url: string | null;
  secretEnv: string | null;
  secretSet: boolean;
  verify: string | null;
  signature: string | null;
  signatureHeader: string | null;
  parser: string | null;
  events: string[];
  filter: Webhook["filter"];
  parserScript: string | null;
  prompt: string | null;
  deliver: string[];
  deliverOnly: boolean;
  coalesce: Webhook["coalesce"] | null;
  rateLimitPerMin: number | null;
  then: Webhook["then"];
  lastDelivery: ReturnType<typeof deliveries>[number] | null;
  problems: string[];
  warnings: string[];
}

function webhookViews(d: ExtRouteDeps): WebhookRow[] {
  const base = d.publicUrl();
  const out: WebhookRow[] = [];
  const entries = [
    ...[...d.engine.config.baseRegistries.webhooks.values()].map((e) => ({
      e,
      repo: null as string | null,
      problems: d.engine.config.baseProblems,
      warnings: registryWarnings(d.engine.config.baseRegistries),
    })),
    ...[...d.engine.config.repos.values()].flatMap((rt) =>
      [...rt.pipeline.registries.webhooks.values()]
        .filter((e) => e.source === "project")
        .map((e) => ({ e, repo: rt.name, problems: rt.problems, warnings: registryWarnings(rt.pipeline.registries) })),
    ),
  ];
  for (const { e, repo, problems, warnings } of entries) {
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
      secretSet: (expandSecret(w.secret, (name) => d.engine.env(name)) ?? "") !== "",
      verify: verifyLabel(w),
      signature: w.signature ?? null,
      signatureHeader: w.signatureHeader ?? null,
      parser: w.parser ?? null,
      events: w.events,
      filter: w.filter,
      parserScript: w.parser !== undefined && isScriptRef(w.parser) ? w.parser : null,
      prompt: w.prompt ?? null,
      deliver: w.deliver,
      deliverOnly: w.deliverOnly,
      coalesce: w.coalesce ?? null,
      rateLimitPerMin: w.rateLimitPerMin ?? null,
      then: w.then,
      lastDelivery: last ?? null,
      problems: problems.filter((p) => p.startsWith(`webhook ${w.id}:`)),
      warnings: warnings.filter((p) => p.startsWith(`webhook ${w.id}:`)),
    });
  }
  return out;
}

function cronRoutes(d: ExtRouteDeps) {
  const find = (ref: string) => {
    const job = findCron(d.engine.config, ref);
    if (job === undefined) throw new HttpError(404, `unknown cron job ${ref}`);
    return job;
  };
  const cron = d.engine.automation.cron;
  return new Hono()
    .get("/cron", (c) => c.json(cronView(d)))
    .get("/registry/entries/cron", valid("query", repoQuery), (c) =>
      c.json(listEntries(d.engine, "cron", repoOf(d.engine, c.req.valid("query").repo))),
    )
    .post("/cron/:id/run", async (c) => {
      const job = find(c.req.param("id"));
      if (job.template) throw new HttpError(409, `cron job ${job.id} runs as watch instances; start one with arise watch add ${job.id}`);
      const { runId, done } = cron.trigger(job, "manual");
      d.engine.automation.pump();
      const settled = await Promise.race([done, new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
      return c.json({ ok: true, runId, run: settled ?? cron.runs(job.key, 1).find((r) => r.id === runId) ?? null });
    })
    .get("/cron/:id/runs", valid("query", limitQuery), (c) => {
      const job = find(c.req.param("id"));
      return c.json({ key: job.key, runs: cron.runs(job.key, limitOf(c.req.valid("query").limit)) });
    });
}

function webhookRoutes(d: ExtRouteDeps) {
  return new Hono()
    .get("/webhooks", (c) => c.json({ items: webhookViews(d) }))
    .get("/registry/entries/webhooks", valid("query", repoQuery), (c) =>
      c.json(listEntries(d.engine, "webhooks", repoOf(d.engine, c.req.valid("query").repo))),
    )
    .get("/webhooks/:id/deliveries", valid("query", limitQuery), (c) => {
      if (resolveWebhook(d.engine, c.req.param("id")) === undefined) throw new HttpError(404, "unknown webhook");
      return c.json({ deliveries: deliveries(d.engine, c.req.param("id"), limitOf(c.req.valid("query").limit)) });
    })
    .post("/webhooks/:id/test", valid("json", testBody), async (c) => {
      const body = c.req.valid("json");
      const headers = Object.fromEntries(Object.entries(body.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
      const r = await handleHook(d.engine, c.req.param("id"), {
        headers: headers,
        raw: JSON.stringify(body.payload ?? {}),
        skipVerify: true,
        wait: true,
      });
      if (r.status === 404) throw new HttpError(404, "unknown webhook");
      return c.json({ ok: r.status < 300, ...r });
    });
}

export function automationRoutes(d: ExtRouteDeps) {
  return new Hono()
    .route("/", integrationRoutes(d))
    .route("/", cronRoutes(d))
    .route("/", webhookRoutes(d))
    .route("/", triggerRoutes(d.engine));
}
