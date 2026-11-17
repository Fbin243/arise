import { verify } from "@octokit/webhooks-methods";
import type { Engine } from "./engine.js";
import { dispatchWebhookTriggers } from "./triggers.js";

export interface WebhookResult {
  status: number;
  body: string;
}

export interface WebhookDeps {
  engine: Engine;
  secret: string;
  resolveLocalPath: (fullName: string) => string | undefined;
  triggerLabel: string;
  fetchIssue?: (fullName: string, number: number) => Promise<{ title: string; body: string }>;
  onTriggerError?: (e: unknown) => void;
}

interface Payload {
  action?: string;
  repository?: { full_name?: string };
  pull_request?: { number: number };
  number?: number;
  issue?: { number: number; title: string; body?: string | null };
  label?: { name: string };
  deployment_status?: { state: string; description?: string | null };
  state?: string;
  sha?: string;
  check_suite?: { pull_requests?: { number: number }[] };
  check_run?: { pull_requests?: { number: number }[] };
}

const OK: WebhookResult = { status: 200, body: "ok" };
const IGNORED: WebhookResult = { status: 200, body: "ignored" };

async function onPullRequest(deps: WebhookDeps, path: string, p: Payload): Promise<WebhookResult> {
  const n = p.pull_request?.number ?? p.number;
  if (n !== undefined) await deps.engine.onPrEvent(path, n);
  return OK;
}

async function onChecks(deps: WebhookDeps, path: string, p: Payload): Promise<WebhookResult> {
  const prs = (p.check_suite ?? p.check_run)?.pull_requests ?? [];
  for (const pr of prs) await deps.engine.onPrEvent(path, pr.number);
  return OK;
}

async function onDeployment(deps: WebhookDeps, path: string, p: Payload): Promise<WebhookResult> {
  const state = p.deployment_status?.state;
  if (state !== "failure" && state !== "error") return OK;
  const ids = await deps.engine.postMergeFailure(path, p.deployment_status?.description ?? "deployment failed");
  return { status: 200, body: `reverted ${ids.length}` };
}

async function onIssue(deps: WebhookDeps, path: string, full: string, p: Payload): Promise<WebhookResult> {
  if (p.action !== "labeled" || p.label?.name !== deps.triggerLabel || p.issue === undefined) return IGNORED;
  const issue = deps.fetchIssue ? await deps.fetchIssue(full, p.issue.number) : { title: p.issue.title, body: p.issue.body ?? "" };
  const id = await deps.engine.quest(path, `${issue.title}\n\n${issue.body}\n\nSource: ${full}#${p.issue.number}`);
  return { status: 200, body: id };
}

async function dispatchEvent(deps: WebhookDeps, event: string, path: string, full: string, p: Payload): Promise<WebhookResult> {
  switch (event) {
    case "pull_request":
    case "pull_request_review":
    case "pull_request_review_comment":
      return onPullRequest(deps, path, p);
    case "check_suite":
    case "check_run":
      return onChecks(deps, path, p);
    case "status":
      await deps.engine.reconcileAll();
      return OK;
    case "deployment_status":
      return onDeployment(deps, path, p);
    case "issues":
      return onIssue(deps, path, full, p);
    default:
      return IGNORED;
  }
}

export async function handleWebhook(
  deps: WebhookDeps,
  headers: { event?: string; delivery?: string; signature?: string },
  raw: string,
): Promise<WebhookResult> {
  if (!headers.signature || !(await verify(deps.secret, raw, headers.signature).catch(() => false))) {
    return { status: 401, body: "bad signature" };
  }
  if (!headers.delivery) return { status: 400, body: "missing delivery" };
  if (!deps.engine.store.claimDelivery(headers.delivery)) return { status: 200, body: "duplicate" };

  const p = JSON.parse(raw) as Payload;
  const full = p.repository?.full_name;
  const path = full ? deps.resolveLocalPath(full) : undefined;
  if (!full || !path) return { status: 202, body: "repo not registered" };
  const event = headers.event ?? "";
  const started = await dispatchWebhookTriggers(deps.engine, path, event, p).catch((e: unknown) => {
    deps.onTriggerError?.(e);
    return [];
  });
  const r = await dispatchEvent(deps, event, path, full, p);
  if (started.length === 0) return r;
  return { status: 200, body: r === IGNORED ? `triggered ${started.join(",")}` : `${r.body}; triggered ${started.join(",")}` };
}
