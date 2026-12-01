import { writeFile } from "node:fs/promises";
import { CI_WORKFLOW, identity, job, labels, number, object, proofName, repository, sha, text, validateJobs } from "./ci-proof-data.js";
import { Github } from "./ci-proof-github.js";
import { checkedTarget } from "./ci-proof-target.js";
import { artifactMeta, sourceHash, validateCommit, validateIntegration, validateReceipt, validateRun } from "./ci-proof-validation.js";

interface Context {
  github: Github;
  repo: string;
  repositoryId: number;
  workflowId: number;
  platform: { mac: string[]; linux: boolean };
}

export async function context(github: Github, repo: string, platform: Context["platform"]): Promise<Context> {
  const [repoData, workflowData] = await Promise.all([github.get(""), github.get("/actions/workflows/ci.yml")]);
  const workflow = object(workflowData);
  if (workflow["path"] !== CI_WORKFLOW) throw new Error("unexpected CI workflow");
  return { github, repo: repository(repo), repositoryId: number(object(repoData)["id"]), workflowId: number(workflow["id"]), platform };
}

async function proof(ctx: Context, runId: number, attempt: number, creating = false) {
  const prefix = `/actions/runs/${number(runId)}`;
  const artifacts = await ctx.github.list(`${prefix}/artifacts`, "artifacts");
  const name = proofName("identity", runId, attempt);
  const matches = artifacts.map(object).filter((item) => item["name"] === name);
  if (matches.length !== 1) throw new Error("missing or duplicate identity artifact");
  const source = identity(await ctx.github.artifact(object(matches[0])));
  if (source.runId !== runId || source.attempt !== attempt || source.repositoryId !== ctx.repositoryId || source.repository !== ctx.repo) {
    throw new Error("identity belongs to another run or repository");
  }
  if (source.linux !== ctx.platform.linux || JSON.stringify(source.mac) !== JSON.stringify(ctx.platform.mac)) {
    throw new Error("proof platform configuration differs from current policy");
  }
  const meta = artifactMeta(artifacts, name, source);
  const run = await ctx.github.get(`${prefix}/attempts/${attempt}`);
  validateRun(source, run, ctx.workflowId, creating);
  const [commit, workflow, lock, cargoLock, jobs] = await Promise.all([
    ctx.github.get(`/git/commits/${source.commit}`),
    ctx.github.get(`/contents/${CI_WORKFLOW}?ref=${source.commit}`),
    ctx.github.get(`/contents/bun.lock?ref=${source.commit}`),
    ctx.github.get(`/contents/packages/desktop/src-tauri/Cargo.lock?ref=${source.commit}`),
    ctx.github.list(`${prefix}/attempts/${attempt}/jobs`, "jobs"),
  ]);
  validateCommit(source, commit);
  if (
    sourceHash(workflow) !== source.workflowHash ||
    sourceHash(lock) !== source.lockHash ||
    sourceHash(cargoLock) !== source.cargoLockHash
  ) {
    throw new Error("tested source hashes differ");
  }
  return { source, meta, artifacts, jobs: jobs.map(job) };
}

export async function createReceipt(ctx: Context, runId: number, attempt: number, expected: { id: number; digest: string }) {
  const checked = await proof(ctx, runId, attempt, true);
  if (checked.meta["id"] !== expected.id || checked.meta["digest"] !== expected.digest)
    throw new Error("pre-test artifact binding changed");
  return {
    version: checked.source.version,
    repositoryId: ctx.repositoryId,
    runId,
    attempt,
    identityArtifactId: number(checked.meta["id"]),
    identityDigest: text(checked.meta["digest"]),
    jobIds: validateJobs(checked.source, checked.jobs, true),
  };
}

async function verifyCandidate(ctx: Context, run: Record<string, unknown>, pr: unknown, target: unknown) {
  const checked = await proof(ctx, number(run["id"]), number(run["run_attempt"]));
  validateIntegration(checked.source, pr, target);
  const meta = artifactMeta(checked.artifacts, proofName("receipt", checked.source.runId, checked.source.attempt), checked.source);
  validateReceipt(checked.source, await ctx.github.artifact(meta), checked.jobs, checked.meta);
  return { runId: checked.source.runId, attempt: checked.source.attempt, pr: checked.source.pr, tree: checked.source.tree };
}

export async function verifyTarget(ctx: Context, targetSha: string) {
  const target = sha(targetSha);
  const [commit, associated] = await Promise.all([ctx.github.get(`/git/commits/${target}`), ctx.github.list(`/commits/${target}/pulls`)]);
  if (object(commit)["sha"] !== target) throw new Error("GitHub returned a different target commit");
  const prs = associated.map(object).filter((item) => typeof item["merged_at"] === "string" && item["merge_commit_sha"] === target);
  if (prs.length !== 1) throw new Error("target must have exactly one merged associated PR");
  const prNumber = number(object(prs[0])["number"]);
  const pr = object(await ctx.github.get(`/pulls/${prNumber}`));
  if (pr["number"] !== prNumber || pr["merge_commit_sha"] !== target) throw new Error("associated PR details do not match target");
  const head = object(pr["head"]);
  sha(head["sha"]);
  const branch = encodeURIComponent(text(head["ref"]));
  const runs = await ctx.github.list(`/actions/workflows/ci.yml/runs?event=pull_request&branch=${branch}`, "workflow_runs");
  const candidates = runs.map(object).filter((run) => run["status"] === "completed" && run["conclusion"] === "success");
  const failures: unknown[] = [];
  for (const run of candidates) {
    try {
      return await verifyCandidate(ctx, run, pr, commit);
    } catch (error) {
      failures.push(error);
    }
  }
  throw new AggregateError(failures, "no valid trusted PR proof for target");
}

export async function requireMain(ctx: Context, target: string): Promise<void> {
  const values = await ctx.github.list(`/actions/workflows/ci.yml/runs?event=push&head_sha=${sha(target)}`, "workflow_runs");
  for (const value of values) {
    const run = object(value);
    const isMain = run["event"] === "push" && run["head_branch"] === "main" && run["head_sha"] === target;
    const owner = object(run["repository"])["id"] === ctx.repositoryId && object(run["head_repository"])["id"] === ctx.repositoryId;
    if (!isMain || !owner || run["workflow_id"] !== ctx.workflowId || run["path"] !== CI_WORKFLOW) continue;
    if (run["status"] !== "completed" || run["conclusion"] !== "success") continue;
    const path = `/actions/runs/${number(run["id"])}/attempts/${number(run["run_attempt"])}/jobs`;
    const jobs = (await ctx.github.list(path, "jobs")).map(job);
    const checks = jobs.filter((item) => item.name === "verify-pr-proof");
    if (checks.length === 1 && checks[0]?.status === "completed" && checks[0]?.conclusion === "success") return;
  }
  throw new Error("exact target has no successful main proof verification");
}

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !["receipt", "verify", "verify-release"].includes(mode ?? "")) {
    throw new Error("usage: bun scripts/ci-proof.ts receipt|verify|verify-release");
  }
  const target = mode === "receipt" ? undefined : await checkedTarget(Bun.env["TARGET_SHA"], Bun.env);
  const repo = repository(Bun.env["GITHUB_REPOSITORY"]);
  const platform = {
    mac: labels(JSON.parse(Bun.env["ARISE_MAC_RUNNER"] || '["self-hosted","macOS","ARM64","arise"]')),
    linux: Bun.env["LINUX_CI"] === "true",
  };
  const ctx = await context(new Github(repo, text(Bun.env["GH_TOKEN"])), repo, platform);
  if (mode === "receipt") {
    const expected = {
      id: number(Number(Bun.env["CAPTURE_ARTIFACT_ID"])),
      digest: `sha256:${sha(Bun.env["CAPTURE_ARTIFACT_DIGEST"], 64)}`,
    };
    const receipt = await createReceipt(ctx, Number(Bun.env["GITHUB_RUN_ID"]), Number(Bun.env["GITHUB_RUN_ATTEMPT"]), expected);
    await writeFile("proof.json", `${JSON.stringify(receipt)}\n`);
    return;
  }
  const verifiedTarget = sha(target);
  const result = await verifyTarget(ctx, verifiedTarget);
  if (mode === "verify-release") await requireMain(ctx, verifiedTarget);
  console.log(`verified PR #${result.pr} run ${result.runId} attempt ${result.attempt} tree ${result.tree}`);
}

if (import.meta.main) await main();
