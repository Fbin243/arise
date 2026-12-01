import { fixtureIdentity, fixtureIntegration, fixtureJobs, fixtureRun, hash, zipProof } from "./ci-proof-fixture.js";
import { Github } from "./ci-proof-github.js";

export function apiFixture() {
  const source = fixtureIdentity();
  const { pr, target } = fixtureIntegration(source);
  const jobs = fixtureJobs(source);
  const identityZip = zipProof(source, { compressed: true });
  const meta = {
    id: 50,
    name: "ci-identity-20-1",
    digest: `sha256:${hash(identityZip)}`,
    size_in_bytes: identityZip.length,
    expired: false,
    expires_at: "2099-01-01T00:00:00Z",
    workflow_run: { id: 20, repository_id: 10, head_repository_id: 10, head_sha: source.head },
  };
  const receipt = {
    version: 1,
    repositoryId: 10,
    runId: 20,
    attempt: 1,
    identityArtifactId: 50,
    identityDigest: meta.digest,
    jobIds: jobs.map((item) => item.id).sort((left, right) => left - right),
  };
  const receiptZip = zipProof(receipt);
  const receiptMeta = { ...meta, id: 51, name: "ci-receipt-20-1", digest: `sha256:${hash(receiptZip)}`, size_in_bytes: receiptZip.length };
  const routes = new Map<string, unknown>([
    ["", { id: 10 }],
    ["/actions/workflows/ci.yml", { id: 40, path: ".github/workflows/ci.yml" }],
    ["/actions/runs/20/artifacts?per_page=100&page=1", { artifacts: [meta, receiptMeta] }],
    ["/actions/artifacts/50/zip", identityZip],
    ["/actions/artifacts/51/zip", receiptZip],
    ["/actions/runs/20/attempts/1", fixtureRun(source)],
    ["/actions/runs/20/attempts/1/jobs?per_page=100&page=1", { jobs }],
    [
      `/git/commits/${source.commit}`,
      { sha: source.commit, tree: { sha: source.tree }, parents: source.parents.map((value) => ({ sha: value })) },
    ],
    [
      `/contents/.github/workflows/ci.yml?ref=${source.commit}`,
      { encoding: "base64", content: Buffer.from("workflow").toString("base64") },
    ],
    [`/contents/bun.lock?ref=${source.commit}`, { encoding: "base64", content: Buffer.from("lock").toString("base64") }],
    [
      `/contents/packages/desktop/src-tauri/Cargo.lock?ref=${source.commit}`,
      { encoding: "base64", content: Buffer.from("cargo-lock").toString("base64") },
    ],
    [`/git/commits/${target.sha}`, target],
    [`/commits/${target.sha}/pulls?per_page=100&page=1`, [pr]],
    ["/pulls/30", pr],
    ["/actions/workflows/ci.yml/runs?event=pull_request&branch=topic&per_page=100&page=1", { workflow_runs: [fixtureRun(source)] }],
  ]);
  const requests: string[] = [];
  const client = new Github(source.repository, "fixture-token", (url) => {
    const path = url.replace("https://api.github.com/repos/owner/repo", "");
    requests.push(path);
    if (!routes.has(path)) throw new Error(`missing fixture route: ${path}`);
    const value = routes.get(path);
    if (Buffer.isBuffer(value)) return Promise.resolve(new Response(new Uint8Array(value)));
    return Promise.resolve(Response.json(value));
  });
  return { source, target, routes, client, requests, meta, receiptMeta };
}
