import { createHmac, timingSafeEqual } from "node:crypto";
import {
  fallbackValue,
  type EmittedEvent,
  type WebhookParseContext,
  type WebhookParser,
  type WebhookRequest,
  defineWebhookParser,
} from "@arise/sdk";
import { withEffectiveCi } from "./checks.js";
import { type GithubConfig, GithubConfigSchema } from "./config.js";
import { observeSnapshots } from "./events.js";
import type { ClientFactory } from "./types.js";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function rec(v: unknown): Record<string, unknown> {
  return isRecord(v) ? v : {};
}

function numbersOf(v: unknown): number[] {
  return Array.isArray(v) ? v.flatMap((x) => (typeof rec(x)["number"] === "number" ? [rec(x)["number"] as number] : [])) : [];
}

export function signatureOf(secret: string, raw: string): string {
  return `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

export function verifySignature(req: WebhookRequest): boolean {
  const given = req.headers["x-hub-signature-256"];
  if (req.secret === undefined || req.secret === "" || given === undefined) return false;
  const want = Buffer.from(signatureOf(req.secret, req.raw));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

function prNumbers(event: string, p: Record<string, unknown>): number[] {
  switch (event) {
    case "pull_request":
    case "pull_request_review":
    case "pull_request_review_comment": {
      const n = rec(p["pull_request"])["number"] ?? p["number"];
      return typeof n === "number" ? [n] : [];
    }
    case "check_suite":
      return numbersOf(rec(p["check_suite"])["pull_requests"]);
    case "check_run":
      return numbersOf(rec(p["check_run"])["pull_requests"]);
    default:
      return [];
  }
}

function deploymentEvent(full: string, p: Record<string, unknown>): EmittedEvent[] {
  const status = rec(p["deployment_status"]);
  if (status["state"] !== "failure" && status["state"] !== "error") return [];
  const sha = typeof rec(p["deployment"])["sha"] === "string" ? (rec(p["deployment"])["sha"] as string) : "";
  const reason = typeof status["description"] === "string" && status["description"] !== "" ? status["description"] : "deployment failed";
  return [
    { name: "github.deployment.failed", payload: { repo: full, sha, reason }, key: `${full}@${sha}:${String(status["id"] ?? reason)}` },
  ];
}

function localPath(ctx: WebhookParseContext<GithubConfig>, full: string, slugs: Map<string, string>): string | undefined {
  return slugs.get(full) ?? ctx.repos().find((r) => r.path === full)?.path;
}

export function githubHooks(clientOf: ClientFactory, observe = observeSnapshots()): WebhookParser {
  const slugs = new Map<string, string>();
  async function refresh(ctx: WebhookParseContext<GithubConfig>): Promise<void> {
    const client = clientOf(ctx.env);
    for (const repo of ctx.repos()) {
      const s = await fallbackValue(client.slugOf(repo.path), undefined, (message) => {
        ctx.warn(`github slug ${repo.path}: ${message}`);
      });
      if (s !== undefined) slugs.set(`${s.owner}/${s.repo}`, repo.path);
    }
  }
  return defineWebhookParser({
    config: GithubConfigSchema,
    verify: (req) => Promise.resolve(verifySignature(req)),
    async parse(req, ctx) {
      const p = rec(req.body);
      const event = req.headers["x-github-event"] ?? "";
      const deliveryId = req.headers["x-github-delivery"];
      const full = typeof rec(p["repository"])["full_name"] === "string" ? (rec(p["repository"])["full_name"] as string) : "";
      await refresh(ctx);
      const repoPath = full === "" ? undefined : localPath(ctx, full, slugs);
      const base = { ...(deliveryId === undefined ? {} : { deliveryId }), ...(repoPath === undefined ? {} : { repoPath }) };
      if (repoPath === undefined) return { ...base, events: [] };
      const events: EmittedEvent[] = deploymentEvent(full, p);
      const client = clientOf(ctx.env);
      for (const n of prNumbers(event, p)) {
        const snap = withEffectiveCi(await client.getPr(repoPath, n), ctx.config.merge.requiredChecks);
        events.push(
          ...observe(full, snap, ctx.config.merge.ciOptional, {
            eventKeys: ctx.eventKeys,
            requiredChecks: ctx.config.merge.requiredChecks,
          }).events,
        );
      }
      return { ...base, events };
    },
  });
}
