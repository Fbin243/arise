import { expect, test } from "bun:test";
import { authorizeBenchmark, benchmarkEvent } from "./benchmark-authorize.js";
import { apiFixture } from "./ci-proof-api-fixture.js";
import { fixtureRun } from "./ci-proof-fixture.js";

function fixture() {
  const api = apiFixture();
  const { source } = api;
  const pr = {
    number: source.pr,
    state: "open",
    head: { sha: source.head, repo: { id: source.repositoryId, full_name: source.repository } },
    base: { ref: "main", sha: source.base, repo: { full_name: source.repository } },
    labels: [{ name: "benchmark:test-parallel" }],
  };
  const event = {
    action: "labeled",
    label: { name: "benchmark:test-parallel" },
    repository: { private: true, full_name: source.repository },
    pull_request: pr,
  };
  api.routes.set("/collaborators/maintainer/permission", { permission: "write" });
  api.routes.set(`/pulls/${source.pr}`, pr);
  api.routes.set(`/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${source.head}&per_page=100&page=1`, {
    workflow_runs: [fixtureRun(source)],
  });
  return { ...api, event, pr, request: { event, repo: source.repository, actor: "maintainer", commit: source.commit } };
}

test("benchmark label requires trusted write actor and successful full CI on the exact checkout", async () => {
  const f = fixture();
  await expect(authorizeBenchmark(f.client, f.request)).resolves.toEqual({
    testedSha: f.source.commit,
    baseSha: f.source.base,
    ciRun: f.source.runId,
    attempt: f.source.attempt,
  });
  expect(f.requests.some((path) => path.includes("/attempts/1/jobs"))).toBe(true);
  expect(f.requests.some((path) => path.includes("/permission"))).toBe(true);
});

test("automatic pushes, unrelated labels, public repositories, forks and malformed requests cannot opt in", () => {
  const f = fixture();
  for (const event of [
    { ...f.event, action: "synchronize" },
    { ...f.event, label: { name: "performance" } },
    { ...f.event, repository: { ...f.event.repository, private: false } },
    { ...f.event, pull_request: { ...f.pr, head: { ...f.pr.head, repo: { full_name: "fork/repo" } } } },
    { ...f.event, pull_request: { ...f.pr, state: "closed" } },
    { ...f.event, pull_request: { ...f.pr, base: { ...f.pr.base, ref: "release" } } },
    {},
  ]) {
    expect(() => benchmarkEvent(event, f.source.repository)).toThrow();
  }
});

test("stale head/base, removed labels and read-only actors fail before accepting a run", async () => {
  for (const change of ["head", "base", "label", "permission"] as const) {
    const f = fixture();
    if (change === "permission") f.routes.set("/collaborators/maintainer/permission", { permission: "read" });
    else {
      const pr = structuredClone(f.pr);
      if (change === "head") pr.head.sha = "f".repeat(40);
      if (change === "base") pr.base.sha = "f".repeat(40);
      if (change === "label") pr.labels = [];
      f.routes.set(`/pulls/${f.source.pr}`, pr);
    }
    await expect(authorizeBenchmark(f.client, f.request)).rejects.toThrow();
  }
});

test("green status without exact capture, complete jobs or accepted run identity is insufficient", async () => {
  for (const change of ["commit", "jobs", "run", "artifact", "pending"] as const) {
    const f = fixture();
    if (change === "commit") f.request.commit = "f".repeat(40);
    if (change === "jobs") f.routes.set("/actions/runs/20/attempts/1/jobs?per_page=100&page=1", { jobs: [] });
    if (change === "run" || change === "pending") {
      const run = { ...fixtureRun(f.source), event: "push", status: change === "pending" ? "in_progress" : "completed" };
      f.routes.set(`/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${f.source.head}&per_page=100&page=1`, {
        workflow_runs: [run],
      });
    }
    if (change === "artifact") f.routes.set("/actions/runs/20/artifacts?per_page=100&page=1", { artifacts: [] });
    await expect(authorizeBenchmark(f.client, f.request)).rejects.toThrow("no successful complete CI proof");
  }
});
