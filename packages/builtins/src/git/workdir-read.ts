import { runManagedCommandBytes } from "@arise/sdk";
import { existsSync } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { git } from "./exec.js";
import { type ParsedPatch, parsePatch } from "./patch-parse.js";
import { ignoredOf, isBinary } from "./workdir-changes.js";
import type { ContentRev, FileContent, FilePatch, TreeEntry } from "./workdir-types.js";

export interface EntryOptions {
  vcs: boolean;
  limit: number;
}

function typeOf(entry: { isDirectory(): boolean; isSymbolicLink(): boolean }): TreeEntry["type"] {
  if (entry.isSymbolicLink()) return "link";
  return entry.isDirectory() ? "dir" : "file";
}

function byTypeThenName(a: TreeEntry, b: TreeEntry): number {
  if (a.type === "dir" && b.type !== "dir") return -1;
  if (b.type === "dir" && a.type !== "dir") return 1;
  return a.name.localeCompare(b.name);
}

export async function listEntries(dir: string, rel: string, opts: EntryOptions): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
  const all = (await readdir(join(dir, rel), { withFileTypes: true })).filter((e) => e.name !== ".git");
  const picked = all.slice(0, opts.limit);
  const entries = await Promise.all(
    picked.map(async (e) => {
      const path = rel === "" ? e.name : `${rel}/${e.name}`;
      const type = typeOf(e);
      const size = type === "file" ? (await lstat(join(dir, path))).size : 0;
      return { name: e.name, path, type, size, ignored: false };
    }),
  );
  if (opts.vcs) {
    const ignored = await ignoredOf(
      dir,
      entries.map((e) => (e.type === "dir" ? `${e.path}/` : e.path)),
    );
    for (const e of entries) e.ignored = ignored.has(e.path) || ignored.has(`${e.path}/`);
  }
  return { entries: entries.sort(byTypeThenName), truncated: all.length > picked.length };
}

export interface PatchOptions {
  mergeBase: string;
  context: number;
  ignoreWhitespace: boolean;
  maxLines: number;
}

async function inIndex(dir: string, rel: string): Promise<boolean> {
  return (await git(dir, ["ls-files", "--error-unmatch", "--", rel], false)).exitCode === 0;
}

export async function rawPatch(dir: string, rel: string, from: string | null, opts: PatchOptions): Promise<ParsedPatch> {
  const flags = ["--no-color", "--no-ext-diff", `-U${opts.context}`, ...(opts.ignoreWhitespace ? ["-w"] : [])];
  const untracked = !(await inIndex(dir, rel)) && existsSync(join(dir, rel));
  const args = untracked
    ? ["diff", "--no-index", ...flags, "--", "/dev/null", rel]
    : ["diff", "-M", ...flags, opts.mergeBase, "--", rel, ...(from === null ? [] : [from])];
  const out = await git(dir, args, false);
  return parsePatch(out.stdout, opts.maxLines);
}

export async function readPatch(dir: string, rel: string, from: string | null, opts: PatchOptions): Promise<FilePatch> {
  const parsed = await rawPatch(dir, rel, from, opts);
  return { path: rel, from, binary: parsed.binary, truncated: parsed.truncated, hunks: parsed.hunks.map((h) => h.hunk) };
}

export interface ContentOptions {
  rev: ContentRev;
  revision: string | null;
  maxBytes: number;
}

function decoded(bytes: Uint8Array): { binary: boolean; text: string | null } {
  if (isBinary(bytes)) return { binary: true, text: null };
  return { binary: false, text: new TextDecoder().decode(bytes) };
}

async function readWork(dir: string, rel: string, opts: ContentOptions): Promise<FileContent> {
  const empty: FileContent = { path: rel, rev: opts.rev, exists: false, binary: false, size: 0, truncated: false, text: null };
  const abs = join(dir, rel);
  if (!existsSync(abs)) return empty;
  const info = await lstat(abs);
  if (!info.isFile()) return { ...empty, exists: true, size: info.size };
  const handle = await open(abs, "r");
  try {
    const length = Math.min(info.size, opts.maxBytes);
    const buffer = new Uint8Array(length);
    await handle.read(buffer, 0, length, 0);
    return { ...empty, exists: true, size: info.size, truncated: info.size > length, ...decoded(buffer) };
  } finally {
    await handle.close();
  }
}

async function readRevision(dir: string, rel: string, opts: ContentOptions): Promise<FileContent> {
  const empty: FileContent = { path: rel, rev: opts.rev, exists: false, binary: false, size: 0, truncated: false, text: null };
  if (opts.revision === null) return empty;
  const spec = `${opts.revision}:${rel}`;
  const sized = await git(dir, ["cat-file", "-s", spec], false);
  if (sized.exitCode !== 0) return empty;
  const size = Number(sized.stdout.trim());
  const blob = await runManagedCommandBytes(["git", "cat-file", "blob", spec], { cwd: dir, reject: false });
  const bytes = Buffer.from(blob.stdout.subarray(0, opts.maxBytes));
  return { ...empty, exists: true, size, truncated: size > bytes.length, ...decoded(bytes) };
}

export function readContent(dir: string, rel: string, opts: ContentOptions): Promise<FileContent> {
  return opts.rev === "work" ? readWork(dir, rel, opts) : readRevision(dir, rel, opts);
}
