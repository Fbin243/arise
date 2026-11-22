import { resolve } from "node:path";
import { type ValidateOptions, validatePack } from "./validate.js";
import { PackError } from "./tree.js";

export interface PublishResult {
  ok: boolean;
  id: string | null;
  version: string | null;
  tag: string | null;
  created: boolean;
  commit: string | null;
  problems: string[];
  next: string[];
}

const TAG = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

async function git(cwd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, out: out.trim(), err: err.trim() };
}

function fail(problems: string[], over: Partial<PublishResult> = {}): PublishResult {
  return { ok: false, id: null, version: null, tag: null, created: false, commit: null, problems, next: [], ...over };
}

export async function publishPack(dir: string, options: ValidateOptions & { tag?: string; dryRun?: boolean }): Promise<PublishResult> {
  const root = resolve(dir);
  const validation = validatePack(root, options);
  const manifest = validation.report;
  if (!validation.ok || manifest === undefined) return fail(validation.problems);
  const tag = options.tag ?? `v${manifest.version}`;
  const base = { id: manifest.id, version: manifest.version, tag };
  if (!TAG.test(tag) || tag.includes("..") || tag.endsWith(".lock")) throw new PackError(`invalid tag ${JSON.stringify(tag)}`);
  const top = await git(root, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return fail(["the pack is not inside a git repository"], base);
  const dirty = await git(root, ["status", "--porcelain", "--", "."]);
  if (dirty.out !== "") return fail(["the pack has uncommitted changes; commit them before publishing", ...dirty.out.split("\n")], base);
  const head = await git(root, ["rev-parse", "HEAD"]);
  const existing = await git(root, ["rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`]);
  const prefix = await git(root, ["rev-parse", "--show-prefix"]);
  const subdir = prefix.out.replace(/\/+$/, "");
  const next = [`git push origin ${tag}`, `arise pack add github:<owner>/<repo>${subdir === "" ? "" : `/${subdir}`}@${tag}`];
  if (existing.code === 0 && existing.out !== head.out)
    return fail([`tag ${tag} already exists at ${existing.out}, not at HEAD ${head.out}`], base);
  if (existing.code === 0) return { ok: true, ...base, created: false, commit: head.out, problems: [], next };
  if (options.dryRun === true) return { ok: true, ...base, created: false, commit: head.out, problems: [], next };
  const made = await git(root, ["tag", tag]);
  if (made.code !== 0) return fail([`git tag failed: ${made.err}`], base);
  return { ok: true, ...base, created: true, commit: head.out, problems: [], next };
}
