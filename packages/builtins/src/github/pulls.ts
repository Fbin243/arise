import type { GithubSlug } from "./types.js";

interface PullInfo {
  number: number;
  html_url: string;
}

export interface PullsApi {
  get(a: { owner: string; repo: string; pull_number: number }): Promise<{ data: { merged: boolean } }>;
  merge(a: { owner: string; repo: string; pull_number: number; merge_method: "squash" }): Promise<unknown>;
  list(a: { owner: string; repo: string; head: string; state: "open" }): Promise<{ data: PullInfo[] }>;
  create(a: { owner: string; repo: string; head: string; base: string; title: string; body: string }): Promise<{ data: PullInfo }>;
}

const NOT_MERGEABLE = new Set([405, 409]);

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

export async function mergePull(pulls: PullsApi, slug: GithubSlug, number: number): Promise<void> {
  const target = { owner: slug.owner, repo: slug.repo, pull_number: number };
  if ((await pulls.get(target)).data.merged) return;
  try {
    await pulls.merge({ ...target, merge_method: "squash" });
  } catch (error) {
    const status = statusOf(error);
    if (status === undefined || !NOT_MERGEABLE.has(status)) throw error;
    if (!(await pulls.get(target)).data.merged) throw error;
  }
}

export async function openPull(
  pulls: PullsApi,
  slug: GithubSlug,
  pr: { branch: string; base: string; title: string; body: string },
): Promise<{ number: number; url: string }> {
  const repo = { owner: slug.owner, repo: slug.repo };
  const existing = await pulls.list({ ...repo, head: `${slug.owner}:${pr.branch}`, state: "open" });
  const open = existing.data[0];
  if (open) return { number: open.number, url: open.html_url };
  const created = await pulls.create({ ...repo, head: pr.branch, base: pr.base, title: pr.title, body: pr.body });
  return { number: created.data.number, url: created.data.html_url };
}
