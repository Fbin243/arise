import { Octokit } from "@octokit/rest";
import { execa } from "execa";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectChecks, summarize } from "./checks.js";
import { EVIDENCE_BRANCH, pushEvidence } from "./evidence.js";
import { mergePull, openPull } from "./pulls.js";
import type { ChangedFile, ClientFactory, GithubClient, GithubSlug, PrSnapshot } from "./types.js";

export const REVIEW_CONTEXT = "arise/review";

const HOOK_EVENTS = [
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "check_suite",
  "check_run",
  "status",
  "deployment_status",
  "issues",
];

export function parseRemote(url: string): GithubSlug {
  const m = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url.trim());
  const owner = m?.[1];
  const repo = m?.[2];
  if (owner === undefined || repo === undefined) throw new Error(`not a GitHub remote: ${url}`);
  return { owner, repo };
}

type Octo = InstanceType<typeof Octokit>;

function summarizeReviews(reviews: { user: { login: string } | null; state: string }[], reviewOk: boolean) {
  const latest = new Map<string, string>();
  for (const r of reviews) if (r.user && r.state !== "COMMENTED") latest.set(r.user.login, r.state);
  const states = [...latest.values()];
  const changesRequested = states.includes("CHANGES_REQUESTED");
  const approved = reviewOk || states.includes("APPROVED");
  return { changesRequested, approved };
}

class OctokitClient implements GithubClient {
  private readonly octokit: Octo;
  private readonly slugs = new Map<string, GithubSlug>();

  constructor(token: string) {
    this.octokit = new Octokit({ auth: token });
  }

  slugOf = async (repoPath: string): Promise<GithubSlug> => {
    const hit = this.slugs.get(repoPath);
    if (hit) return hit;
    const r = await execa("git", ["remote", "get-url", "origin"], { cwd: repoPath });
    const slug = parseRemote(r.stdout);
    this.slugs.set(repoPath, slug);
    return slug;
  };

  async openPr({ repoPath, branch, base, title, body }: Parameters<GithubClient["openPr"]>[0]) {
    const s = await this.slugOf(repoPath);
    return openPull(this.octokit.pulls, s, { branch, base, title, body });
  }

  async getPr(repoPath: string, number: number): Promise<PrSnapshot> {
    const { octokit } = this;
    const s = await this.slugOf(repoPath);
    const pr = (await octokit.pulls.get({ ...s, pull_number: number })).data;
    const sha = pr.head.sha;
    const [checks, suites, status, reviews, files] = await Promise.all([
      octokit.checks.listForRef({ ...s, ref: sha, per_page: 100 }),
      octokit.checks.listSuitesForRef({ ...s, ref: sha, per_page: 100 }),
      octokit.repos.getCombinedStatusForRef({ ...s, ref: sha }),
      octokit.pulls.listReviews({ ...s, pull_number: number, per_page: 100 }),
      octokit.paginate(octokit.pulls.listFiles, { ...s, pull_number: number, per_page: 100 }),
    ]);
    const collected = collectChecks(
      checks.data.check_runs.map((c) => ({
        name: c.name,
        status: c.status,
        conclusion: c.conclusion,
        title: c.output?.title,
        id: c.id,
        completed_at: c.completed_at,
      })),
      suites.data.check_suites.map((x) => ({ status: x.status, conclusion: x.conclusion, app: x.app?.slug ?? "unknown" })),
      status.data.statuses.map((x) => ({ context: x.context, state: x.state, description: x.description })),
      REVIEW_CONTEXT,
    );
    const { changesRequested, approved } = summarizeReviews(reviews.data, collected.reviewOk);
    const changed: ChangedFile[] = files.map((f) => ({ path: f.filename, additions: f.additions, deletions: f.deletions }));
    return {
      number,
      url: pr.html_url,
      draft: pr.draft ?? false,
      ciState: summarize(collected.checks.map((i) => i.state)),
      checks: collected.checks,
      changesRequested,
      conflict: pr.mergeable === false || pr.mergeable_state === "dirty",
      approved,
      reviewPending: !approved && !changesRequested,
      headSha: sha,
      merged: pr.merged,
      files: changed,
    };
  }

  async merge(repoPath: string, number: number): Promise<void> {
    const s = await this.slugOf(repoPath);
    await mergePull(this.octokit.pulls, s, number);
  }

  async setCheck(repoPath: string, check: Parameters<GithubClient["setCheck"]>[1]): Promise<void> {
    const s = await this.slugOf(repoPath);
    await this.octokit.repos.createCommitStatus({
      ...s,
      sha: check.sha,
      state: check.state,
      context: check.name,
      description: check.summary.slice(0, 140),
    });
  }

  async openRevertPr(repoPath: string, number: number, reason: string) {
    const s = await this.slugOf(repoPath);
    const pr = (await this.octokit.pulls.get({ ...s, pull_number: number })).data;
    if (!pr.merge_commit_sha) throw new Error("PR has no merge commit");
    const base = pr.base.ref;
    const branch = `arise/revert-${number}`;
    await this.pushRevert(repoPath, { base, branch, sha: pr.merge_commit_sha });
    const r = await this.octokit.pulls.create({
      ...s,
      head: branch,
      base,
      title: `Revert #${number}`,
      body: `Automatic revert: ${reason}`,
    });
    return { number: r.data.number, url: r.data.html_url };
  }

  private async pushRevert(repoPath: string, revert: { base: string; branch: string; sha: string }): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), "arise-revert-"));
    const run = (args: string[]) => execa("git", args, { cwd: repoPath });
    await run(["fetch", "origin", revert.base]);
    await run(["worktree", "add", "-B", revert.branch, dir, `origin/${revert.base}`]);
    try {
      await execa("git", ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "revert", "--no-edit", revert.sha], { cwd: dir });
      await execa("git", ["push", "--force-with-lease", "-u", "origin", revert.branch], { cwd: dir });
    } finally {
      await execa("git", ["worktree", "remove", "--force", dir], { cwd: repoPath, reject: false });
    }
  }

  async ensureWebhook(repoPath: string, publicUrl: string, secret: string): Promise<void> {
    const s = await this.slugOf(repoPath);
    const url = `${publicUrl.replace(/\/$/, "")}/hooks/github`;
    const hooks = await this.octokit.repos.listWebhooks({ owner: s.owner, repo: s.repo });
    const mine = hooks.data.find((h) => /\/(hooks|webhooks)\/github$/.test(h.config.url ?? ""));
    const config = { url, content_type: "json", secret, insecure_ssl: "0" };
    if (mine) await this.octokit.repos.updateWebhook({ ...s, hook_id: mine.id, config, events: HOOK_EVENTS, active: true });
    else await this.octokit.repos.createWebhook({ ...s, config, events: HOOK_EVENTS, active: true });
  }

  async uploadEvidence(repoPath: string, prefix: string, images: { name: string; path: string }[]): Promise<string[]> {
    const s = await this.slugOf(repoPath);
    const paths = await pushEvidence(repoPath, prefix, images);
    return paths.map((p) => evidenceUrl(s, p));
  }
}

export function evidenceUrl(s: GithubSlug, path: string): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${s.owner}/${s.repo}/blob/${EVIDENCE_BRANCH}/${encoded}?raw=true`;
}

export function createOctokitClient(token: string): GithubClient {
  return new OctokitClient(token);
}

export function lazyClientFactory(): ClientFactory {
  let cached: { token: string; client: GithubClient } | undefined;
  return (env) => {
    const token = env("GITHUB_TOKEN") ?? "";
    if (token === "") throw new Error("GITHUB_TOKEN is not set");
    if (cached?.token !== token) cached = { token, client: createOctokitClient(token) };
    return cached.client;
  };
}
