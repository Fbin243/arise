import { verify } from "@octokit/webhooks-methods";
import type { Engine } from "./engine.js";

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
  if (!path) return { status: 202, body: "repo not registered" };

  switch (headers.event) {
    case "pull_request":
    case "pull_request_review":
    case "pull_request_review_comment": {
      const n = p.pull_request?.number ?? p.number;
      if (n) await deps.engine.onPrEvent(path, n);
      return { status: 200, body: "ok" };
    }
    case "check_suite":
    case "check_run": {
      const prs = (p.check_suite ?? p.check_run)?.pull_requests ?? [];
      for (const pr of prs) await deps.engine.onPrEvent(path, pr.number);
      return { status: 200, body: "ok" };
    }
    case "status": {
      await deps.engine.reconcileAll();
      return { status: 200, body: "ok" };
    }
    case "deployment_status": {
      const state = p.deployment_status?.state;
      if (state === "failure" || state === "error") {
        const ids = await deps.engine.postMergeFailure(path, p.deployment_status?.description ?? "deployment failed");
        return { status: 200, body: `reverted ${ids.length}` };
      }
      return { status: 200, body: "ok" };
    }
    case "issues": {
      if (p.action === "labeled" && p.label?.name === deps.triggerLabel && p.issue && full) {
        const issue = deps.fetchIssue ? await deps.fetchIssue(full, p.issue.number) : { title: p.issue.title, body: p.issue.body ?? "" };
        const id = await deps.engine.quest(path, `${issue.title}\n\n${issue.body}\n\nSource: ${full}#${p.issue.number}`);
        return { status: 200, body: id };
      }
      return { status: 200, body: "ignored" };
    }
    default:
      return { status: 200, body: "ignored" };
  }
}
