import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnManaged } from "@arise/sdk/managed-process";
import { registerResource, releaseResource, resourceLedgerRoot } from "@arise/sdk";
import type { ResourceRecord } from "@arise/sdk/resource-ledger";
import { readProcessEnv } from "../boot/env.js";
import { readTar, stripCommonRoot, writeEntries } from "./tar.js";
import type { PackSpec } from "./spec.js";
import { PackError, cleanSubdir, copyTree } from "./tree.js";

export interface SourceOptions {
  githubBase: string;
  git: string;
  fetch: (url: string) => Promise<Response>;
  staging: string;
  home?: string | undefined;
}

export interface Fetched {
  dir: string;
  root: string;
  commit: string | null;
  spec: PackSpec;
  ownership: { ledger: string; entry: ResourceRecord };
}

export interface RemoteRef {
  kind: "tag" | "branch" | "missing";
  commit: string | null;
}

const GIT_TIMEOUT_MS = 120_000;
const MAX_DOWNLOAD = 100 * 1024 * 1024;
const SHA = /^[0-9a-f]{40}$/;

function gitEnv(): Record<string, string> {
  return { ...readProcessEnv(), GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true", GIT_OPTIONAL_LOCKS: "0" };
}

const SAFE_CONFIG = ["-c", "protocol.ext.allow=never", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

interface GitResult {
  code: number;
  out: Uint8Array;
  err: string;
}

async function git(options: SourceOptions, args: string[], cwd?: string): Promise<GitResult> {
  mkdirSync(options.staging, { recursive: true });
  const proc = await spawnManaged([options.git, ...SAFE_CONFIG, ...args], {
    cwd: cwd ?? options.staging,
    env: { ...gitEnv(), ...(options.home === undefined ? {} : { ARISE_HOME: options.home }) },
  });
  await proc.stdin.end();
  const timer = setTimeout(() => proc.kill(), GIT_TIMEOUT_MS);
  try {
    const [out, err, code] = await Promise.all([new Response(proc.stdout).bytes(), new Response(proc.stderr).text(), proc.exited]);
    return { code, out, err: err.trim() };
  } finally {
    clearTimeout(timer);
  }
}

async function gitText(options: SourceOptions, args: string[], cwd?: string): Promise<string> {
  const result = await git(options, args, cwd);
  if (result.code !== 0) throw new PackError(`git ${args[0] ?? ""} failed: ${result.err}`);
  return new TextDecoder().decode(result.out).trim();
}

export function remoteUrl(spec: PackSpec, options: SourceOptions): string {
  if (spec.kind === "github") return `${options.githubBase.replace(/\/+$/, "")}/${spec.owner}/${spec.repo}.git`;
  if (spec.kind === "git") return spec.url;
  throw new PackError("this source has no git remote");
}

export async function remoteTags(spec: PackSpec, options: SourceOptions): Promise<Array<{ tag: string; commit: string }>> {
  const text = await gitText(options, ["ls-remote", "--tags", "--", remoteUrl(spec, options)]);
  const found = new Map<string, string>();
  for (const line of text.split("\n")) {
    const [sha = "", ref = ""] = line.split("\t");
    const match = /^refs\/tags\/(.+?)(\^\{\})?$/.exec(ref);
    if (!SHA.test(sha) || match === null) continue;
    const tag = match[1] ?? "";
    if (match[2] !== undefined || !found.has(tag)) found.set(tag, sha);
  }
  return [...found].map(([tag, commit]) => ({ tag, commit }));
}

export async function remoteRef(spec: PackSpec, ref: string, options: SourceOptions): Promise<RemoteRef> {
  const text = await gitText(options, [
    "ls-remote",
    "--",
    remoteUrl(spec, options),
    `refs/tags/${ref}`,
    `refs/tags/${ref}^{}`,
    `refs/heads/${ref}`,
  ]);
  let tag: string | null = null;
  let branch: string | null = null;
  for (const line of text.split("\n")) {
    const [sha = "", name = ""] = line.split("\t");
    if (name === `refs/tags/${ref}^{}` || (name === `refs/tags/${ref}` && tag === null)) tag = sha;
    if (name === `refs/heads/${ref}`) branch = sha;
  }
  if (tag !== null) return { kind: "tag", commit: tag };
  if (branch !== null) return { kind: "branch", commit: branch };
  return { kind: "missing", commit: null };
}

export async function remoteHead(spec: PackSpec, options: SourceOptions): Promise<string | null> {
  const text = await gitText(options, ["ls-remote", "--", remoteUrl(spec, options), "HEAD"]);
  const sha = text.split("\t")[0] ?? "";
  return SHA.test(sha) ? sha : null;
}

async function fetchCommit(spec: PackSpec, options: SourceOptions, repo: string, pin: string | null): Promise<string> {
  const url = remoteUrl(spec, options);
  const ref = spec.kind === "github" || spec.kind === "git" ? spec.ref : undefined;
  const wanted = pin ?? (ref !== undefined && SHA.test(ref) ? ref : null);
  await gitText(options, ["init", "-q", "--bare", repo]);
  const shallow = await git(options, ["fetch", "-q", "--depth", "1", "--no-tags", "--", url, wanted ?? ref ?? "HEAD"], repo);
  if (shallow.code !== 0) {
    if (wanted === null) throw new PackError(`cannot fetch ${ref ?? "HEAD"} from ${url}: ${shallow.err}`);
    await gitText(options, ["fetch", "-q", "--", url, "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*"], repo);
    await gitText(options, ["cat-file", "-e", `${wanted}^{commit}`], repo);
    return wanted;
  }
  const commit = await gitText(options, ["rev-parse", "FETCH_HEAD^{commit}"], repo);
  if (pin !== null && commit !== pin) throw new PackError(`fetched commit ${commit} does not match locked commit ${pin}`);
  return commit;
}

async function fromGit(
  spec: PackSpec & { kind: "github" | "git" },
  options: SourceOptions,
  pin: string | null,
  dest: string,
): Promise<string> {
  const repo = join(dest, "..", "repo.git");
  try {
    const commit = await fetchCommit(spec, options, repo, pin);
    const tree = spec.subdir === "" ? `${commit}:` : `${commit}:${spec.subdir}`;
    const archive = await git(options, ["archive", "--format=tar", tree], repo);
    if (archive.code !== 0)
      throw new PackError(`cannot export ${spec.subdir === "" ? "the repository root" : spec.subdir}: ${archive.err}`);
    writeEntries(readTar(archive.out).entries, dest);
    return commit;
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

async function download(url: string, options: SourceOptions): Promise<Uint8Array> {
  const response = await options.fetch(url);
  if (!response.ok) throw new PackError(`download failed: ${url} returned HTTP ${String(response.status)}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_DOWNLOAD) throw new PackError("download is too large");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > MAX_DOWNLOAD) throw new PackError("download is too large");
    chunks.push(part.value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function fromTarball(spec: PackSpec & { kind: "tarball" }, options: SourceOptions, dest: string): Promise<string | null> {
  const contents = readTar(await download(spec.url, options));
  const stripped = stripCommonRoot(contents.entries);
  const subdir = cleanSubdir(spec.subdir);
  const entries =
    subdir === ""
      ? stripped
      : stripped
          .filter((entry) => entry.path.startsWith(`${subdir}/`))
          .map((entry) => ({ ...entry, path: entry.path.slice(subdir.length + 1) }));
  if (entries.length === 0) throw new PackError(`the archive has no files${subdir === "" ? "" : ` under ${subdir}`}`);
  writeEntries(entries, dest);
  return contents.comment !== undefined && SHA.test(contents.comment) ? contents.comment : null;
}

export async function fetchPack(spec: PackSpec, options: SourceOptions, pin: string | null = null): Promise<Fetched> {
  mkdirSync(options.staging, { recursive: true });
  const root = mkdtempSync(join(options.staging, "pack-"));
  const ledger = resourceLedgerRoot(options.home);
  const entry = registerResource(ledger, root, { kind: "tree" });
  const ownership = { ledger, entry };
  const dir = join(root, "pack");
  try {
    if (spec.kind === "github" || spec.kind === "git")
      return { dir, root, spec, ownership, commit: await fromGit(spec, options, pin, dir) };
    if (spec.kind === "tarball") return { dir, root, spec, ownership, commit: await fromTarball(spec, options, dir) };
    if (!existsSync(spec.path) || !statSync(spec.path).isDirectory()) throw new PackError(`${spec.path} is not a directory`);
    copyTree(spec.path, dir);
    return { dir, root, spec, ownership, commit: null };
  } catch (error) {
    releaseResource(ledger, entry);
    throw error;
  }
}

export function discard(fetched: Pick<Fetched, "root" | "ownership">): void {
  if (fetched.ownership === undefined) throw new PackError("pack staging ownership is missing");
  releaseResource(fetched.ownership.ledger, fetched.ownership.entry);
}
