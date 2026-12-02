import { createHash } from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { ArchiveError, extractMembers } from "./archive.js";
import type { ManifestAsset } from "./metadata.js";
import type { ReleaseAsset, ReleaseSource } from "./releases.js";
import { SourceError } from "./source.js";
import { stagingPaths } from "./swap.js";
import { fsyncPath } from "./fsio.js";
import { type OwnedTree, createOwnedTree, removeOwnedTree } from "./safe-tree.js";

const MAX_EXPANDED = 800 * 1024 * 1024;

export class StageError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "StageError";
  }
}

export interface StageInput {
  source: ReleaseSource;
  assets: readonly ReleaseAsset[];
  asset: ManifestAsset;
  version: string;
  dest: string;
  id: string;
  smoke: (binary: string, version: string) => Promise<boolean>;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function field(text: string, name: string): string | undefined {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null) return undefined;
  const value = Object.entries(raw).find(([key]) => key === name)?.[1];
  return typeof value === "string" ? value : undefined;
}

async function download(input: StageInput): Promise<Uint8Array> {
  const listed = input.assets.find((candidate) => candidate.name === input.asset.name);
  if (listed === undefined) throw new StageError("asset-missing", `release has no ${input.asset.name}`);
  if (listed.size !== input.asset.size) throw new StageError("size-mismatch", "the release asset size differs from the signed manifest");
  try {
    const bytes = await input.source.download(listed, input.asset.size);
    if (bytes.byteLength !== input.asset.size)
      throw new StageError("size-mismatch", "the downloaded size differs from the signed manifest");
    if (sha256(bytes) !== input.asset.sha256)
      throw new StageError("digest-mismatch", "the downloaded archive does not match the signed digest");
    return bytes;
  } catch (error) {
    if (error instanceof SourceError) throw new StageError(`download-${error.code}`, error.message);
    throw error;
  }
}

function unpack(archive: Uint8Array, asset: ManifestAsset, version: string): Uint8Array {
  const stem = asset.name.slice(0, -".tar.gz".length);
  try {
    const members = extractMembers(archive, [`${stem}/arise`, `${stem}/build-info.json`], MAX_EXPANDED);
    const binary = members.get(`${stem}/arise`);
    const info = members.get(`${stem}/build-info.json`);
    if (binary === undefined || info === undefined) throw new StageError("bad-archive", "archive members are missing");
    if (sha256(binary) !== asset.binarySha256) throw new StageError("binary-mismatch", "the binary does not match the signed digest");
    const text = new TextDecoder().decode(info);
    if (field(text, "buildId") !== asset.buildId || field(text, "version") !== version || field(text, "assetsHash") !== asset.assetsHash) {
      throw new StageError("build-mismatch", "the archive build info does not match the signed manifest");
    }
    return binary;
  } catch (error) {
    if (error instanceof ArchiveError) throw new StageError(error.code, error.message);
    throw error;
  }
}

export async function stageCandidate(input: StageInput): Promise<{ candidate: string; dir: string }> {
  const { dir, candidate } = stagingPaths(input.dest, input.id);
  let tree: OwnedTree | undefined;
  try {
    const binary = unpack(await download(input), input.asset, input.version);
    tree = createOwnedTree(dirname(dir), basename(dir), "stage", input.id);
    writeFileSync(candidate, binary, { mode: 0o755, flag: "wx" });
    chmodSync(candidate, 0o755);
    fsyncPath(candidate);
    fsyncPath(dir);
    if (!(await input.smoke(candidate, input.version)))
      throw new StageError("smoke-failed", "the candidate did not report the expected version");
    return { candidate, dir };
  } catch (error) {
    if (tree !== undefined) removeOwnedTree(tree);
    throw error;
  }
}

export async function runSmoke(binary: string, version: string): Promise<boolean> {
  try {
    const { runManagedCommand } = await import("@arise/sdk");
    const result = await runManagedCommand([binary, "version"], { env: { PATH: "/usr/bin:/bin" }, timeoutMs: 15_000, reject: false });
    return result.exitCode === 0 && /^arise (\S+) \(api \d+, config \d+\)$/.exec(result.stdout.trim())?.[1] === version;
  } catch {
    return false;
  }
}
