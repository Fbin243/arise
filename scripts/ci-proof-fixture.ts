import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { expectedJobs, type Identity, identity } from "./ci-proof-data.js";

export function fixtureIdentity(): Identity {
  return identity({
    version: 1,
    repository: "owner/repo",
    repositoryId: 10,
    runId: 20,
    attempt: 1,
    pr: 30,
    head: "a".repeat(40),
    base: "b".repeat(40),
    commit: "c".repeat(40),
    tree: "d".repeat(40),
    parents: ["b".repeat(40), "a".repeat(40)],
    workflowHash: hash("workflow"),
    lockHash: hash("lock"),
    cargoLockHash: hash("cargo-lock"),
    packageManager: "bun@1.4.4",
    bun: "1.4.4",
    runtime: "2.3.2",
    mac: ["self-hosted", "macOS", "ARM64", "arise"],
    linux: false,
  });
}

export function hash(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function zipProof(value: unknown, options: { compressed?: boolean; name?: string; size?: number } = {}): Buffer {
  const plain = Buffer.from(JSON.stringify(value));
  const body = options.compressed ? deflateRawSync(plain) : plain;
  const name = Buffer.from(options.name ?? "proof.json");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(options.compressed ? 8 : 0, 8);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(options.size ?? plain.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(options.compressed ? 8 : 0, 10);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(options.size ?? plain.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + body.length, 16);
  return Buffer.concat([local, name, body, central, name, end]);
}

export function fixtureJobs(source = fixtureIdentity()) {
  return [...expectedJobs(source)].map(([name, conclusion], index) => ({ id: index + 100, name, status: "completed", conclusion }));
}

export function fixtureRun(source = fixtureIdentity()) {
  return {
    id: source.runId,
    run_attempt: source.attempt,
    workflow_id: 40,
    path: ".github/workflows/ci.yml",
    event: "pull_request",
    head_sha: source.head,
    repository: { id: source.repositoryId },
    head_repository: { id: source.repositoryId },
    pull_requests: [{ number: source.pr }],
    status: "completed",
    conclusion: "success",
  };
}

export function fixtureIntegration(source = fixtureIdentity()) {
  return {
    target: { sha: "e".repeat(40), tree: { sha: source.tree }, parents: [{ sha: source.base }] },
    pr: {
      number: source.pr,
      merged: true,
      merged_at: "2026-12-01T00:00:00Z",
      merge_commit_sha: "e".repeat(40),
      head: { sha: source.head, ref: "topic", repo: { id: source.repositoryId } },
      base: { ref: "main", repo: { id: source.repositoryId } },
    },
  };
}
