import { createHash } from "node:crypto";
import { array, CI_WORKFLOW, type Identity, type Job, matchesRunHead, number, object, sha, text, validateJobs } from "./ci-proof-data.js";

export function validateRun(source: Identity, value: unknown, workflowId: number, creating = false): void {
  const run = object(value);
  const prs = array(run["pull_requests"]);
  if (
    run["id"] !== source.runId ||
    run["run_attempt"] !== source.attempt ||
    run["workflow_id"] !== workflowId ||
    run["path"] !== CI_WORKFLOW ||
    run["event"] !== "pull_request" ||
    !matchesRunHead(source, run["head_sha"]) ||
    object(run["repository"])["id"] !== source.repositoryId ||
    object(run["head_repository"])["id"] !== source.repositoryId ||
    prs.length !== 1 ||
    object(prs[0])["number"] !== source.pr
  ) {
    throw new Error("run identity, event or PR ownership mismatch");
  }
  const status = creating ? "in_progress" : "completed";
  const conclusion = creating ? null : "success";
  if (run["status"] !== status || run["conclusion"] !== conclusion) throw new Error("CI run is not accepted");
}

export function validateCommit(source: Identity, value: unknown): void {
  const commit = object(value);
  const parents = array(commit["parents"]).map((item) => sha(object(item)["sha"]));
  if (
    commit["sha"] !== source.commit ||
    object(commit["tree"])["sha"] !== source.tree ||
    JSON.stringify(parents) !== JSON.stringify(source.parents)
  ) {
    throw new Error("captured checkout differs from GitHub commit");
  }
}

export function validateIntegration(source: Identity, prValue: unknown, targetValue: unknown): void {
  const pr = object(prValue);
  const head = object(pr["head"]);
  const base = object(pr["base"]);
  const target = object(targetValue);
  if (
    pr["number"] !== source.pr ||
    pr["merged"] !== true ||
    pr["merge_commit_sha"] !== target["sha"] ||
    head["sha"] !== source.head ||
    object(head["repo"])["id"] !== source.repositoryId ||
    object(base["repo"])["id"] !== source.repositoryId ||
    base["ref"] !== "main" ||
    object(target["tree"])["sha"] !== source.tree
  ) {
    throw new Error("target is not the tested merged same-repository PR tree");
  }
  const parents = array(target["parents"]).map((item) => sha(object(item)["sha"]));
  const merge = parents.length === 2 && parents[1] === source.head;
  const squash = parents.length === 1;
  if (parents[0] !== source.base || (!merge && !squash)) throw new Error("stale base or unsupported integration lineage");
}

export function sourceHash(value: unknown): string {
  const file = object(value);
  const content = file["content"];
  if (file["encoding"] !== "base64" || typeof content !== "string" || content.length > 4 * 1024 * 1024) {
    throw new Error("unsupported source content");
  }
  return createHash("sha256").update(Buffer.from(content, "base64")).digest("hex");
}

export function validateReceipt(source: Identity, value: unknown, jobs: Job[], artifact: Record<string, unknown>): void {
  const receipt = object(value);
  const ids = array(receipt["jobIds"]).map(number);
  const expected = validateJobs(source, jobs);
  if (
    receipt["version"] !== source.version ||
    receipt["repositoryId"] !== source.repositoryId ||
    receipt["runId"] !== source.runId ||
    receipt["attempt"] !== source.attempt ||
    receipt["identityArtifactId"] !== artifact["id"] ||
    receipt["identityDigest"] !== artifact["digest"] ||
    JSON.stringify(ids) !== JSON.stringify(expected)
  ) {
    throw new Error("receipt does not bind the exact run, identity artifact and jobs");
  }
}

export function artifactMeta(values: unknown[], name: string, source: Identity): Record<string, unknown> {
  const matches = values.map(object).filter((item) => item["name"] === name);
  if (matches.length !== 1) throw new Error("missing or duplicate proof artifact");
  const result = object(matches[0]);
  const run = object(result["workflow_run"]);
  if (
    run["id"] !== source.runId ||
    run["repository_id"] !== source.repositoryId ||
    run["head_repository_id"] !== source.repositoryId ||
    !matchesRunHead(source, run["head_sha"]) ||
    result["expired"] !== false
  ) {
    throw new Error("artifact run or repository ownership mismatch");
  }
  text(result["digest"]);
  return result;
}
