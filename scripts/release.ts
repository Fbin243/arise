import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FILES, readVersions, setVersion, versionProblems } from "./desktop-version.ts";

const VERSION = /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/;
const JSON_VERSION = /("version":\s*")[^"]+(")/;
const DESKTOP_FILES: readonly string[] = [FILES.package, FILES.tauriConf, FILES.cargoToml, FILES.cargoLock];

export function isVersion(value: string): boolean {
  return VERSION.exec(value)?.[0] === value;
}

export function tagVersion(tag: string): string {
  const version = tag.startsWith("v") ? tag.slice(1) : "";
  if (!isVersion(version)) throw new Error(`tag "${tag}" must look like v1.2.3 or v1.2.3-rc.1`);
  return version;
}

export function isPrerelease(version: string): boolean {
  return version.includes("-");
}

export function packageFiles(root: string): string[] {
  const nested = readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, "packages", entry.name, "package.json")))
    .map((entry) => `packages/${entry.name}/package.json`)
    .sort();
  const tests = existsSync(join(root, "tests/package.json")) ? ["tests/package.json"] : [];
  return ["package.json", ...nested, ...tests];
}

function packageVersion(text: string): string | undefined {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const found = Object.entries(parsed).find(([key]) => key === "version")?.[1];
  return typeof found === "string" ? found : undefined;
}

export function verifyProblems(version: string, read: (file: string) => string, files: readonly string[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    const found = packageVersion(read(file));
    if (found !== version) problems.push(`${file}: version ${found ?? "missing"} differs from ${version}`);
  }
  return [...problems, ...versionProblems(readVersions(read), version)];
}

export function bumpFiles(read: (file: string) => string, files: readonly string[], version: string): Record<string, string> {
  if (!isVersion(version)) throw new Error(`version "${version}" must look like 1.2.3 or 1.2.3-rc.1`);
  const desktop = setVersion(Object.fromEntries(DESKTOP_FILES.map((file) => [file, read(file)])), version);
  const updated: Record<string, string> = {};
  for (const file of files) {
    if (file in desktop) continue;
    updated[file] = read(file).replace(JSON_VERSION, `$1${version}$2`);
  }
  return { ...updated, ...desktop };
}

function usage(): never {
  throw new Error("usage: bun scripts/release.ts verify-tag <tag> | bump <version>");
}

export function runRelease(args: readonly string[], root: string): string[] {
  const [command, value] = args;
  if (value === undefined) return usage();
  const read = (file: string): string => readFileSync(join(root, file), "utf8");
  const files = packageFiles(root);
  if (command === "verify-tag") return verifyProblems(tagVersion(value), read, files);
  if (command !== "bump") return usage();
  for (const [file, text] of Object.entries(bumpFiles(read, files, value))) writeFileSync(join(root, file), text);
  const lock = Bun.spawnSync(["bun", "install", "--lockfile-only", "--ignore-scripts"], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (lock.exitCode !== 0) throw new Error("failed to synchronize bun.lock; review the version changes before retrying");
  return verifyProblems(value, read, files);
}

if (import.meta.main) {
  try {
    const problems = runRelease(process.argv.slice(2), resolve(import.meta.dir, ".."));
    for (const problem of problems) console.error(problem);
    console.log(`release: ${problems.length === 0 ? "ok" : `${String(problems.length)} problem(s)`}`);
    process.exit(problems.length === 0 ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
