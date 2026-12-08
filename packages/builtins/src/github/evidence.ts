import { runManagedCommand } from "@arise/sdk";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { EVIDENCE_DIR, EVIDENCE_NOTES } from "../evidence.js";

export const EVIDENCE_BRANCH = "arise-evidence";

const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TRACKING_REF = "refs/arise/evidence";
const PUSH_ATTEMPTS = 3;

export interface EvidenceImage {
  name: string;
  path: string;
}

export interface Evidence {
  notes: string;
  images: EvidenceImage[];
}

async function readNotes(dir: string): Promise<string> {
  try {
    return (await readFile(join(dir, EVIDENCE_NOTES), "utf8")).trim();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

async function listImages(dir: string): Promise<EvidenceImage[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  const images: EvidenceImage[] = [];
  for (const name of names.sort()) {
    if (!IMAGE_TYPES.has(extname(name).toLowerCase())) continue;
    const path = join(dir, name);
    const info = await stat(path);
    if (info.isFile() && info.size <= MAX_IMAGE_BYTES) images.push({ name, path });
    if (images.length === MAX_IMAGES) break;
  }
  return images;
}

export async function readEvidence(worktree: string): Promise<Evidence> {
  const dir = join(worktree, EVIDENCE_DIR);
  return { notes: await readNotes(dir), images: await listImages(dir) };
}

function gitIn(repoPath: string, args: string[], env: Record<string, string> = {}) {
  return runManagedCommand(["git", ...args], { cwd: repoPath, env, extendEnv: true, reject: false });
}

async function must(repoPath: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const r = await gitIn(repoPath, args, env);
  if (r.exitCode !== 0) throw new Error(`git ${args[0] ?? ""} failed: ${r.stderr}`);
  return r.stdout.trim();
}

async function parentOf(repoPath: string): Promise<string | undefined> {
  await gitIn(repoPath, ["fetch", "origin", `+refs/heads/${EVIDENCE_BRANCH}:${TRACKING_REF}`]);
  const r = await gitIn(repoPath, ["rev-parse", "--verify", "--quiet", `${TRACKING_REF}^{commit}`]);
  return r.exitCode === 0 ? r.stdout.trim() : undefined;
}

async function commitImages(repoPath: string, files: { path: string; target: string }[], prefix: string): Promise<string> {
  const parent = await parentOf(repoPath);
  const index = join(await must(repoPath, ["rev-parse", "--absolute-git-dir"]), "arise-evidence.index");
  const env = { GIT_INDEX_FILE: index };
  await must(repoPath, parent === undefined ? ["read-tree", "--empty"] : ["read-tree", parent], env);
  for (const f of files) {
    const blob = await must(repoPath, ["hash-object", "-w", f.path]);
    await must(repoPath, ["update-index", "--add", "--cacheinfo", `100644,${blob},${f.target}`], env);
  }
  const tree = await must(repoPath, ["write-tree"], env);
  const parents = parent === undefined ? [] : ["-p", parent];
  const identity = ["-c", "user.name=arise", "-c", "user.email=arise@localhost"];
  return must(repoPath, [...identity, "commit-tree", tree, ...parents, "-m", `evidence: ${prefix}`]);
}

export async function pushEvidence(repoPath: string, prefix: string, images: EvidenceImage[]): Promise<string[]> {
  if (images.length === 0) return [];
  const files = images.map((i) => ({ path: i.path, target: `${prefix}/${i.name}` }));
  let error = "";
  for (let attempt = 0; attempt < PUSH_ATTEMPTS; attempt += 1) {
    const commit = await commitImages(repoPath, files, prefix);
    const r = await gitIn(repoPath, ["push", "origin", `${commit}:refs/heads/${EVIDENCE_BRANCH}`]);
    if (r.exitCode === 0) return files.map((f) => f.target);
    error = r.stderr;
  }
  throw new Error(`could not push evidence: ${error}`);
}
