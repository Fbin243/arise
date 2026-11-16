import type { Octokit } from "@octokit/rest";

const EVENTS = [
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "check_suite",
  "check_run",
  "status",
  "deployment_status",
  "issues",
];

export async function ensureWebhook(octokit: Octokit, owner: string, repo: string, publicUrl: string, secret: string): Promise<number> {
  const url = `${publicUrl.replace(/\/$/, "")}/webhooks/github`;
  const hooks = await octokit.repos.listWebhooks({ owner, repo });
  const mine = hooks.data.find((h) => (h.config.url ?? "").endsWith("/webhooks/github"));
  const config = { url, content_type: "json", secret, insecure_ssl: "0" };
  if (mine) {
    await octokit.repos.updateWebhook({ owner, repo, hook_id: mine.id, config, events: EVENTS, active: true });
    return mine.id;
  }
  const created = await octokit.repos.createWebhook({ owner, repo, config, events: EVENTS, active: true });
  return created.data.id;
}
