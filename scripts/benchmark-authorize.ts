import { appendFile, readFile } from "node:fs/promises";
import { array, identity, job, number, object, proofName, repository, sha, text, validateJobs } from "./ci-proof-data.js";
import { Github } from "./ci-proof-github.js";
import { artifactMeta, validateRun } from "./ci-proof-validation.js";

export function benchmarkEvent(value: unknown, repo: string) {
  const event = object(value);
  const pr = object(event["pull_request"]);
  const head = object(pr["head"]);
  const base = object(pr["base"]);
  if (
    event["action"] !== "labeled" ||
    object(event["label"])["name"] !== "benchmark:test-parallel" ||
    object(event["repository"])["private"] !== true ||
    object(event["repository"])["full_name"] !== repo ||
    object(head["repo"])["full_name"] !== repo ||
    object(base["repo"])["full_name"] !== repo ||
    base["ref"] !== "main" ||
    pr["state"] !== "open"
  ) {
    throw new Error("benchmark requires an explicit same-repository private PR label event");
  }
  return {
    repo,
    pr: number(pr["number"]),
    head: sha(head["sha"]),
    base: sha(base["sha"]),
    repositoryId: number(object(head["repo"])["id"]),
  };
}

async function acceptedRun(github: Github, run: Record<string, unknown>, expected: ReturnType<typeof benchmarkEvent> & { commit: string }) {
  const id = number(run["id"]);
  const attempt = number(run["run_attempt"]);
  const artifacts = await github.list(`/actions/runs/${id}/artifacts`, "artifacts");
  const matches = artifacts.map(object).filter((item) => item["name"] === proofName("identity", id, attempt));
  if (matches.length !== 1) throw new Error("CI must publish one stage-one identity artifact");
  const source = identity(await github.artifact(object(matches[0])));
  if (
    source.commit !== expected.commit ||
    source.repository !== expected.repo ||
    source.head !== expected.head ||
    source.base !== expected.base ||
    source.pr !== expected.pr ||
    source.repositoryId !== expected.repositoryId ||
    source.runId !== id ||
    source.attempt !== attempt
  ) {
    throw new Error("CI did not test this exact PR checkout");
  }
  artifactMeta(artifacts, proofName("identity", id, attempt), source);
  const workflow = object(await github.get("/actions/workflows/ci.yml"));
  validateRun(source, run, number(workflow["id"]));
  const jobs = await github.list(`/actions/runs/${id}/attempts/${attempt}/jobs`, "jobs");
  validateJobs(source, jobs.map(job));
  return { testedSha: source.commit, baseSha: source.base, ciRun: id, attempt };
}

export async function authorizeBenchmark(github: Github, request: { event: unknown; repo: string; actor: string; commit: string }) {
  const expected = benchmarkEvent(request.event, repository(request.repo));
  const permission = object(await github.get(`/collaborators/${encodeURIComponent(text(request.actor))}/permission`));
  if (!["admin", "maintain", "write"].includes(text(permission["permission"]))) throw new Error("label actor lacks trusted write access");
  const current = object(await github.get(`/pulls/${expected.pr}`));
  if (
    current["state"] !== "open" ||
    object(current["head"])["sha"] !== expected.head ||
    object(current["base"])["sha"] !== expected.base ||
    object(current["base"])["ref"] !== "main" ||
    !array(current["labels"]).some((item) => object(item)["name"] === "benchmark:test-parallel")
  ) {
    throw new Error("PR changed or label was removed; add the label again after CI passes");
  }
  const runs = await github.list(`/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${expected.head}`, "workflow_runs");
  const failures: unknown[] = [];
  for (const value of runs) {
    const run = object(value);
    if (run["status"] !== "completed" || run["conclusion"] !== "success") continue;
    try {
      return await acceptedRun(github, run, { ...expected, commit: sha(request.commit) });
    } catch (error) {
      failures.push(error);
    }
  }
  throw new AggregateError(failures, "no successful complete CI proof for the labeled checkout");
}

if (import.meta.main) {
  const repo = repository(Bun.env["GITHUB_REPOSITORY"]);
  const result = await authorizeBenchmark(new Github(repo, text(Bun.env["GH_TOKEN"])), {
    event: JSON.parse(await readFile(text(Bun.env["GITHUB_EVENT_PATH"]), "utf8")),
    repo,
    actor: text(Bun.env["GITHUB_ACTOR"]),
    commit: sha(Bun.env["GITHUB_SHA"]),
  });
  await appendFile(text(Bun.env["GITHUB_OUTPUT"]), `tested_sha=${result.testedSha}\nbase_sha=${result.baseSha}\n`);
}
