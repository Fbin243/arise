import { expect, test } from "bun:test";
import { apiFixture } from "./ci-proof-api-fixture.js";
import { fixtureJobs, fixtureRun } from "./ci-proof-fixture.js";
import { context, createReceipt, requireMain, verifyTarget } from "./ci-proof.js";

async function ready(fixture: ReturnType<typeof apiFixture>) {
  return context(fixture.client, fixture.source.repository, { mac: fixture.source.mac, linux: fixture.source.linux });
}

test("consumer verifies API-backed synthetic-tree proof for a squash commit with a different SHA", async () => {
  const fixture = apiFixture();
  const result = await verifyTarget(await ready(fixture), fixture.target.sha);
  expect(result).toEqual({ runId: 20, attempt: 1, pr: 30, tree: fixture.source.tree });
  expect(fixture.requests).toContain("/actions/runs/20/attempts/1/jobs?per_page=100&page=1");
  expect(fixture.target.sha).not.toBe(fixture.source.commit);
  fixture.routes.set("/actions/runs/20/attempts/1", { ...fixtureRun(), head_sha: fixture.source.commit });
  expect((await verifyTarget(await ready(fixture), fixture.target.sha)).tree).toBe(fixture.source.tree);
});

test("receipt checks every completed job and records its own ID without claiming it completed", async () => {
  const fixture = apiFixture();
  fixture.routes.set("/actions/runs/20/attempts/1", { ...fixtureRun(), status: "in_progress", conclusion: null });
  const jobs = fixtureJobs().map((item) => (item.name === "receipt" ? { ...item, status: "in_progress", conclusion: null } : item));
  fixture.routes.set("/actions/runs/20/attempts/1/jobs?per_page=100&page=1", { jobs });
  const binding = { id: fixture.meta.id, digest: fixture.meta.digest };
  expect(await createReceipt(await ready(fixture), 20, 1, binding)).toMatchObject({ runId: 20, identityArtifactId: 50, attempt: 1 });
  await expect(createReceipt(await ready(fixture), 20, 1, { ...binding, id: 999 })).rejects.toThrow("pre-test artifact binding");
  const failed = jobs.map((item) => (item.name === "check" ? { ...item, conclusion: "failure" } : item));
  fixture.routes.set("/actions/runs/20/attempts/1/jobs?per_page=100&page=1", { jobs: failed });
  await expect(createReceipt(await ready(fixture), 20, 1, binding)).rejects.toThrow("not accepted");
});

test("direct pushes, missing/expired/foreign artifacts, skipped jobs and modified source cannot reuse green CI", async () => {
  const cases: Array<(fixture: ReturnType<typeof apiFixture>) => void> = [
    (fixture) => fixture.routes.set(`/commits/${fixture.target.sha}/pulls?per_page=100&page=1`, []),
    (fixture) => fixture.routes.set(`/git/commits/${fixture.target.sha}`, { ...fixture.target, sha: fixture.source.head }),
    (fixture) => fixture.routes.set("/pulls/30", { number: 999, merge_commit_sha: fixture.target.sha }),
    (fixture) => fixture.routes.set("/actions/runs/20/artifacts?per_page=100&page=1", { artifacts: [] }),
    (fixture) =>
      fixture.routes.set("/actions/runs/20/artifacts?per_page=100&page=1", {
        artifacts: [{ ...fixture.meta, expired: true }, fixture.receiptMeta],
      }),
    (fixture) =>
      fixture.routes.set("/actions/runs/20/artifacts?per_page=100&page=1", {
        artifacts: [{ ...fixture.meta, workflow_run: { ...fixture.meta.workflow_run, head_repository_id: 999 } }, fixture.receiptMeta],
      }),
    (fixture) =>
      fixture.routes.set("/actions/runs/20/attempts/1/jobs?per_page=100&page=1", {
        jobs: fixtureJobs().map((item) => (item.name === "check" ? { ...item, conclusion: "skipped" } : item)),
      }),
    (fixture) =>
      fixture.routes.set(`/contents/bun.lock?ref=${fixture.source.commit}`, {
        encoding: "base64",
        content: Buffer.from("modified").toString("base64"),
      }),
    (fixture) =>
      fixture.routes.set(`/contents/.github/workflows/ci.yml?ref=${fixture.source.commit}`, {
        encoding: "base64",
        content: Buffer.from("modified").toString("base64"),
      }),
    (fixture) => fixture.routes.set("/actions/runs/20/attempts/1", { ...fixtureRun(), head_repository: { id: 999 } }),
    (fixture) => fixture.routes.set("/actions/runs/20/attempts/1", { ...fixtureRun(), run_attempt: 2 }),
  ];
  for (const change of cases) {
    const fixture = apiFixture();
    change(fixture);
    await expect(verifyTarget(await ready(fixture), fixture.target.sha)).rejects.toThrow();
  }
});

test("platform configuration drift is rejected rather than inheriting disabled Linux coverage", async () => {
  const fixture = apiFixture();
  const ctx = await context(fixture.client, fixture.source.repository, { mac: fixture.source.mac, linux: true });
  await expect(verifyTarget(ctx, fixture.target.sha)).rejects.toThrow("no valid");
});

test("release reuse additionally requires completed exact-SHA main verification from the expected producer", async () => {
  const fixture = apiFixture();
  const path = `/actions/workflows/ci.yml/runs?event=push&head_sha=${fixture.target.sha}&per_page=100&page=1`;
  const run = { ...fixtureRun(), id: 60, event: "push", head_branch: "main", head_sha: fixture.target.sha };
  fixture.routes.set(path, { workflow_runs: [run] });
  const jobsPath = "/actions/runs/60/attempts/1/jobs?per_page=100&page=1";
  fixture.routes.set(jobsPath, { jobs: [{ id: 70, name: "verify-pr-proof", status: "completed", conclusion: "success" }] });
  const ctx = await ready(fixture);
  await expect(requireMain(ctx, fixture.target.sha)).resolves.toBeUndefined();
  for (const change of [
    { head_sha: fixture.source.head },
    { head_branch: "other" },
    { event: "pull_request" },
    { head_repository: { id: 999 } },
    { workflow_id: 999 },
    { path: "other.yml" },
    { status: "in_progress" },
    { conclusion: "failure" },
  ]) {
    fixture.routes.set(path, { workflow_runs: [{ ...run, ...change }] });
    await expect(requireMain(ctx, fixture.target.sha)).rejects.toThrow("no successful main");
  }
  fixture.routes.set(path, { workflow_runs: [run] });
  fixture.routes.set(jobsPath, { jobs: [{ id: 70, name: "verify-pr-proof", status: "completed", conclusion: "skipped" }] });
  await expect(requireMain(ctx, fixture.target.sha)).rejects.toThrow();
});
