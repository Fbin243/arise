import { expect, test } from "bun:test";
import { capturedEvent } from "./ci-proof-capture.js";
import { identity, job, labels, proofName, sha, validateJobs } from "./ci-proof-data.js";
import { fixtureIdentity, fixtureIntegration, fixtureJobs, fixtureRun, hash } from "./ci-proof-fixture.js";
import { artifactMeta, sourceHash, validateCommit, validateIntegration, validateReceipt, validateRun } from "./ci-proof-validation.js";

test("pre-test identity distinguishes the checked merge SHA from PR-head run metadata", () => {
  const source = fixtureIdentity();
  expect(source.commit).not.toBe(source.head);
  expect(() => validateRun(source, fixtureRun(), 40)).not.toThrow();
  expect(() => validateRun(source, { ...fixtureRun(), head_sha: source.commit }, 40)).not.toThrow();
  expect(proofName("identity", 20, 2)).toBe("ci-identity-20-2");
  for (const change of [
    { version: 2 },
    { attempt: 0 },
    { commit: "not-sha" },
    { parents: [source.head, source.base] },
    { packageManager: "bun@wrong" },
    { mac: [] },
    { linux: "false" },
  ]) {
    expect(() => identity({ ...source, ...change })).toThrow();
  }
  expect(() => sha("F".repeat(40))).toThrow();
  expect(() => labels(["bad\nlabel"])).toThrow();
});

test("capture rejects forks, off-main bases, a different platform repository and non-merge refs", () => {
  const source = fixtureIdentity();
  const event = {
    repository: { id: 10, full_name: "owner/repo" },
    pull_request: {
      number: 30,
      head: { sha: source.head, repo: { id: 10 } },
      base: { sha: source.base, ref: "main", repo: { id: 10 } },
    },
  };
  const env = {
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_REPOSITORY_ID: "10",
    GITHUB_REF: "refs/pull/30/merge",
  };
  expect(capturedEvent(event, env).head).toBe(source.head);
  const fork = structuredClone(event);
  fork.pull_request.head.repo.id = 999;
  expect(() => capturedEvent(fork, env)).toThrow("same-repository");
  const branch = structuredClone(event);
  branch.pull_request.base.ref = "other";
  expect(() => capturedEvent(branch, env)).toThrow("same-repository");
  expect(() => capturedEvent(event, { ...env, GITHUB_REF: "refs/heads/main" })).toThrow("synthetic merge");
  expect(() => capturedEvent(event, { ...env, GITHUB_EVENT_NAME: "push" })).toThrow();
  expect(() => capturedEvent(event, { ...env, GITHUB_REPOSITORY_ID: "999" })).toThrow();
});

test("required CI inventory is exhaustive, unique, complete and platform-policy specific", () => {
  const source = fixtureIdentity();
  const jobs = fixtureJobs();
  expect(validateJobs(source, jobs)).toHaveLength(6);
  const linux = { ...source, linux: true };
  expect(validateJobs(linux, fixtureJobs(linux))).toHaveLength(8);
  expect(() => validateJobs(linux, jobs)).toThrow();
  expect(() => validateJobs(source, jobs.slice(1))).toThrow();
  expect(() => validateJobs(source, [...jobs, ...jobs])).toThrow();
  for (const conclusion of ["failure", "cancelled", "timed_out", "neutral", "skipped"]) {
    const changed = fixtureJobs().map((item, index) => (index === 1 ? { ...item, conclusion } : item));
    expect(() => validateJobs(source, changed)).toThrow("not accepted");
  }
  const duplicate = fixtureJobs().map((item, index) => (index === 1 ? { ...item, name: "capture" } : item));
  expect(() => validateJobs(source, duplicate)).toThrow();
  const pending = fixtureJobs().map((item) => (item.name === "receipt" ? { ...item, status: "in_progress", conclusion: null } : item));
  expect(validateJobs(source, pending, true)).toHaveLength(6);
  expect(() => validateJobs(source, pending)).toThrow();
  expect(() => job({ id: 1, name: "check", status: "completed", conclusion: 1 })).toThrow();
});

test("run ownership, workflow, event, attempt and PR association are all mandatory", () => {
  const source = fixtureIdentity();
  for (const change of [
    { id: 999 },
    { run_attempt: 2 },
    { workflow_id: 999 },
    { path: "other.yml" },
    { event: "push" },
    { head_sha: source.base },
    { repository: { id: 999 } },
    { head_repository: { id: 999 } },
    { pull_requests: [{ number: 999 }] },
    { status: "in_progress" },
    { conclusion: "failure" },
  ]) {
    expect(() => validateRun(source, { ...fixtureRun(), ...change }, 40)).toThrow();
  }
  expect(() => validateRun(source, { ...fixtureRun(), status: "in_progress", conclusion: null }, 40, true)).not.toThrow();
});

test("tree equality accepts associated merge/squash lineage but not a stale base, rebase or foreign PR", () => {
  const source = fixtureIdentity();
  const { pr, target } = fixtureIntegration();
  expect(() => validateIntegration(source, pr, target)).not.toThrow();
  expect(() => validateIntegration(source, pr, { ...target, parents: [{ sha: source.base }, { sha: source.head }] })).not.toThrow();
  for (const change of [
    { merged: false },
    { number: 999 },
    { merge_commit_sha: source.commit },
    { head: { sha: source.head, repo: { id: 999 } } },
    { head: { sha: source.base, repo: { id: 10 } } },
    { base: { ref: "other", repo: { id: 10 } } },
  ]) {
    expect(() => validateIntegration(source, { ...pr, ...change }, target)).toThrow();
  }
  expect(() => validateIntegration(source, pr, { ...target, tree: { sha: source.base } })).toThrow();
  expect(() => validateIntegration(source, pr, { ...target, parents: [{ sha: source.head }] })).toThrow("lineage");
  expect(() => validateIntegration(source, pr, { ...target, parents: [{ sha: source.base }, { sha: source.base }] })).toThrow("lineage");
  const commit = { sha: source.commit, tree: { sha: source.tree }, parents: source.parents.map((value) => ({ sha: value })) };
  expect(() => validateCommit(source, commit)).not.toThrow();
  expect(() => validateCommit(source, { ...commit, sha: source.head })).toThrow();
});

test("receipt binds API-owned immutable artifacts and the exact complete job IDs", () => {
  const source = fixtureIdentity();
  const meta = {
    id: 50,
    name: proofName("identity", 20, 1),
    digest: `sha256:${hash("zip")}`,
    expired: false,
    workflow_run: { id: 20, repository_id: 10, head_repository_id: 10, head_sha: source.head },
  };
  expect(artifactMeta([meta], meta.name, source)).toBe(meta);
  for (const change of [
    { expired: true },
    { workflow_run: { ...meta.workflow_run, id: 999 } },
    { workflow_run: { ...meta.workflow_run, head_repository_id: 999 } },
  ]) {
    expect(() => artifactMeta([{ ...meta, ...change }], meta.name, source)).toThrow();
  }
  expect(() => artifactMeta([], meta.name, source)).toThrow();
  expect(() => artifactMeta([meta, meta], meta.name, source)).toThrow();
  const jobs = fixtureJobs();
  const receipt = {
    version: 1,
    repositoryId: 10,
    runId: 20,
    attempt: 1,
    identityArtifactId: 50,
    identityDigest: meta.digest,
    jobIds: validateJobs(source, jobs),
  };
  expect(() => validateReceipt(source, receipt, jobs, meta)).not.toThrow();
  for (const change of [{ attempt: 2 }, { identityArtifactId: 51 }, { identityDigest: "wrong" }, { jobIds: [100] }]) {
    expect(() => validateReceipt(source, { ...receipt, ...change }, jobs, meta)).toThrow();
  }
  expect(sourceHash({ encoding: "base64", content: Buffer.from("workflow").toString("base64") })).toBe(source.workflowHash);
  expect(() => sourceHash({ encoding: "utf8", content: "workflow" })).toThrow();
});
