import { Octokit } from "@octokit/rest";
import { execa } from "execa";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangedFile, DeploymentState, PrSnapshot, VcsPort } from "@arise/core";

export async function resolveGithubToken(): Promise<string> {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  const r = await execa("gh", ["auth", "token"], { reject: false });
  if (r.exitCode !== 0 || !r.stdout.trim()) throw new Error("no GitHub token: set GITHUB_TOKEN or run gh auth login");
  return r.stdout.trim();
}

export function parseRemote(url: string): { owner: string; repo: string } {
  const m = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url.trim());
  const owner = m?.[1];
  const repo = m?.[2];
  if (owner === undefined || repo === undefined) throw new Error(`not a GitHub remote: ${url}`);
  return { owner, repo };
}

export const REVIEW_CONTEXT = "arise/review";

type Signal = "pending" | "success" | "failure";

function statusSignal(state: string): Signal {
  if (state === "success") return "success";
  if (state === "pending") return "pending";
  return "failure";
}

export function deploymentStateOf(state: string | undefined): DeploymentState["state"] {
  switch (state) {
    case undefined:
      return "none";
    case "success":
      return "success";
    case "failure":
    case "error":
      return "failure";
    case "inactive":
      return "inactive";
    default:
      return "pending";
  }
}

function summarizeSignals(signals: Signal[]): "none" | Signal {
  if (signals.length === 0) return "none";
  if (signals.includes("failure")) return "failure";
  if (signals.includes("pending")) return "pending";
  return "success";
}

export function createGithubVcs(
  token: string,
): VcsPort & { octokit: Octokit; slugOf(repoPath: string): Promise<{ owner: string; repo: string }> } {
  const octokit = new Octokit({ auth: token });
  const slugs = new Map<string, { owner: string; repo: string }>();

  async function slugOf(repoPath: string) {
    const hit = slugs.get(repoPath);
    if (hit) return hit;
    const r = await execa("git", ["remote", "get-url", "origin"], { cwd: repoPath });
    const slug = parseRemote(r.stdout);
    slugs.set(repoPath, slug);
    return slug;
  }

  return {
    octokit,
    slugOf,
    async openPr({ repoPath, branch, base, title, body }) {
      const s = await slugOf(repoPath);
      const existing = await octokit.pulls.list({ ...s, head: `${s.owner}:${branch}`, state: "open" });
      if (existing.data[0]) return { number: existing.data[0].number, url: existing.data[0].html_url };
      const r = await octokit.pulls.create({ ...s, head: branch, base, title, body });
      return { number: r.data.number, url: r.data.html_url };
    },
    async getPr(repoPath, number): Promise<PrSnapshot> {
      const s = await slugOf(repoPath);
      const pr = (await octokit.pulls.get({ ...s, pull_number: number })).data;
      const sha = pr.head.sha;
      const [checks, status, reviews, files] = await Promise.all([
        octokit.checks.listForRef({ ...s, ref: sha, per_page: 100 }),
        octokit.repos.getCombinedStatusForRef({ ...s, ref: sha }),
        octokit.pulls.listReviews({ ...s, pull_number: number, per_page: 100 }),
        octokit.paginate(octokit.pulls.listFiles, { ...s, pull_number: number, per_page: 100 }),
      ]);
      const signals: ("pending" | "success" | "failure")[] = [];
      for (const c of checks.data.check_runs) {
        if (c.name === REVIEW_CONTEXT) continue;
        if (c.status !== "completed") signals.push("pending");
        else if (["success", "neutral", "skipped"].includes(c.conclusion ?? "")) signals.push("success");
        else signals.push("failure");
      }
      let reviewOk = false;
      for (const st of status.data.statuses) {
        if (st.context === REVIEW_CONTEXT) {
          reviewOk = st.state === "success";
          continue;
        }
        signals.push(statusSignal(st.state));
      }
      const ciState = summarizeSignals(signals);
      const latest = new Map<string, string>();
      for (const r of reviews.data) if (r.user && r.state !== "COMMENTED") latest.set(r.user.login, r.state);
      const states = [...latest.values()];
      const changesRequested = states.includes("CHANGES_REQUESTED");
      const approved = reviewOk || states.includes("APPROVED");
      const changed: ChangedFile[] = files.map((f) => ({ path: f.filename, additions: f.additions, deletions: f.deletions }));
      return {
        number,
        url: pr.html_url,
        draft: pr.draft ?? false,
        ciState,
        changesRequested,
        conflict: pr.mergeable === false || pr.mergeable_state === "dirty",
        approved,
        reviewPending: !approved && !changesRequested,
        headSha: sha,
        merged: pr.merged,
        files: changed,
      };
    },
    async merge(repoPath, number) {
      const s = await slugOf(repoPath);
      await octokit.pulls.merge({ ...s, pull_number: number, merge_method: "squash" });
    },
    async comment(repoPath, number, body) {
      const s = await slugOf(repoPath);
      await octokit.issues.createComment({ ...s, issue_number: number, body });
    },
    async setCheck(repoPath, sha, name, state, summary) {
      const s = await slugOf(repoPath);
      await octokit.repos.createCommitStatus({ ...s, sha, state, context: name, description: summary.slice(0, 140) });
    },
    async deployment(repoPath, ref, environment): Promise<DeploymentState> {
      const s = await slugOf(repoPath);
      const list = await octokit.repos.listDeployments({ ...s, ref, per_page: 1, ...(environment ? { environment } : {}) });
      const dep = list.data[0];
      if (dep === undefined) return { environment: environment ?? "", state: "none", description: "no deployment", url: "" };
      const statuses = await octokit.repos.listDeploymentStatuses({ ...s, deployment_id: dep.id, per_page: 1 });
      const st = statuses.data[0];
      return {
        environment: dep.environment,
        state: deploymentStateOf(st?.state),
        description: st?.description ?? "",
        url: st?.environment_url ?? st?.target_url ?? "",
      };
    },
    async openRevertPr(repoPath, number, reason) {
      const s = await slugOf(repoPath);
      const pr = (await octokit.pulls.get({ ...s, pull_number: number })).data;
      if (!pr.merge_commit_sha) throw new Error("PR has no merge commit");
      const base = pr.base.ref;
      const branch = `arise/revert-${number}`;
      const dir = await mkdtemp(join(tmpdir(), "arise-revert-"));
      const run = (args: string[]) => execa("git", args, { cwd: repoPath });
      await run(["fetch", "origin", base]);
      await run(["worktree", "add", "-B", branch, dir, `origin/${base}`]);
      try {
        await execa("git", ["-c", "user.name=arise", "-c", "user.email=arise@localhost", "revert", "--no-edit", pr.merge_commit_sha], {
          cwd: dir,
        });
        await execa("git", ["push", "--force-with-lease", "-u", "origin", branch], { cwd: dir });
      } finally {
        await execa("git", ["worktree", "remove", "--force", dir], { cwd: repoPath, reject: false });
      }
      const r = await octokit.pulls.create({ ...s, head: branch, base, title: `Revert #${number}`, body: `Automatic revert: ${reason}` });
      return { number: r.data.number, url: r.data.html_url };
    },
  };
}
