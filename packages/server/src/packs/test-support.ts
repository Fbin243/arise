import { API_VERSION } from "@arise/sdk/plugin";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import { readProcessEnv } from "../boot/env.js";
import { PackManager } from "./manager.js";
import type { PackScope } from "./store.js";

export function tempDir(prefix = "arise-packs-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeTree(root: string, files: Record<string, string>, executable: readonly string[] = []): void {
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, ...path.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    chmodSync(full, executable.includes(path) ? 0o755 : 0o644);
  }
}

export function manifestText(over: Record<string, unknown> = {}): string {
  return stringify({ id: "acme/hello", version: "1.0.0", arise: ">=1.0 <2", description: "test pack", ...over });
}

export function runGit(dir: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: dir,
    env: {
      ...readProcessEnv(),
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
  });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

export interface Commit {
  files: Record<string, string>;
  executable?: string[];
  tag?: string;
  message?: string;
}

export function makeRepo(dir: string, commits: readonly Commit[]): string[] {
  mkdirSync(dir, { recursive: true });
  runGit(dir, "init", "-q", "-b", "main");
  const shas: string[] = [];
  for (const commit of commits) {
    writeTree(dir, commit.files, commit.executable ?? []);
    runGit(dir, "add", "-A");
    runGit(dir, "commit", "-q", "-m", commit.message ?? "commit");
    shas.push(runGit(dir, "rev-parse", "HEAD"));
    if (commit.tag !== undefined) runGit(dir, "tag", commit.tag);
  }
  return shas;
}

export interface Fixture {
  root: string;
  home: string;
  project: string;
  base: string;
  manager: PackManager;
  user: PackScope;
  projectScope: PackScope;
}

export function fixture(remoteBase?: string): Fixture {
  const root = tempDir();
  const home = join(root, "home");
  const project = join(root, "project");
  const base = remoteBase ?? join(root, "remote");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(project, ".arise"), { recursive: true });
  writeTree(home, { "config.yaml": "configVersion: 1\n" });
  writeTree(join(project, ".arise"), { "config.yaml": "configVersion: 1\n" });
  mkdirSync(base, { recursive: true });
  const manager = new PackManager({
    source: { githubBase: `file://${base}`, git: "git", fetch: (url) => fetch(url), home },
    inspect: { apiVersion: API_VERSION, which: (bin) => Bun.which(bin) },
    cwd: root,
  });
  return {
    root,
    home,
    project,
    base,
    manager,
    user: { kind: "user", root: home },
    projectScope: { kind: "project", root: join(project, ".arise") },
  };
}

export async function install(f: Fixture, source: string, scope: PackScope = f.user): Promise<string[]> {
  const inspection = await f.manager.inspectAdd(scope, source, scope.kind === "project" ? [f.user] : []);
  return f.manager.confirm(inspection.token, inspection.token);
}

export function remote(f: Fixture, name: string, commits: readonly Commit[]): string[] {
  return makeRepo(join(f.base, `${name}.git`), commits);
}

export interface TarSpec {
  path: string;
  data?: string;
  type?: string;
  mode?: number;
  pax?: Record<string, string>;
}

function block(path: string, size: number, type: string, mode: number): Uint8Array {
  const head = new Uint8Array(512);
  const put = (text: string, at: number) => head.set(new TextEncoder().encode(text), at);
  put(path.slice(0, 100), 0);
  put(`${mode.toString(8).padStart(7, "0")}\0`, 100);
  put(`${size.toString(8).padStart(11, "0")}\0`, 124);
  put(type, 156);
  put("ustar\0", 257);
  return head;
}

function padded(text: string): Uint8Array {
  const raw = new TextEncoder().encode(text);
  const out = new Uint8Array(Math.ceil(raw.length / 512) * 512);
  out.set(raw);
  return out;
}

export function tarOf(entries: readonly TarSpec[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const entry of entries) {
    if (entry.pax !== undefined) {
      const body = Object.entries(entry.pax)
        .map(([key, value]) => {
          const rest = ` ${key}=${value}\n`;
          let length = rest.length + 1;
          while (`${String(length)}${rest}`.length !== length) length = `${String(length)}${rest}`.length;
          return `${String(length)}${rest}`;
        })
        .join("");
      parts.push(block("pax", Buffer.byteLength(body), entry.type === "g" ? "g" : "x", 0o644), padded(body));
      if (entry.type === "g") continue;
    }
    const data = entry.data ?? "";
    parts.push(block(entry.path, Buffer.byteLength(data), entry.type ?? "0", entry.mode ?? 0o644), padded(data));
  }
  parts.push(new Uint8Array(1024));
  return new Uint8Array(Buffer.concat(parts));
}
