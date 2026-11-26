import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export interface Versions {
  root: string | undefined;
  package: string | undefined;
  tauriConf: string | undefined;
  cargoToml: string | undefined;
  cargoLock: string | undefined;
}

export const FILES = {
  root: "package.json",
  package: "packages/desktop/package.json",
  tauriConf: "packages/desktop/src-tauri/tauri.conf.json",
  cargoToml: "packages/desktop/src-tauri/Cargo.toml",
  cargoLock: "packages/desktop/src-tauri/Cargo.lock",
} as const;

const CRATE = "arise-desktop";
const TOML_VERSION = /^version = "([^"]+)"$/m;
const LOCK_ENTRY = new RegExp(`(name = "${CRATE}"\\nversion = ")([^"]+)(")`);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function jsonVersion(text: string): string | undefined {
  const parsed: unknown = JSON.parse(text);
  return isRecord(parsed) && typeof parsed["version"] === "string" ? parsed["version"] : undefined;
}

function cargoTomlVersion(text: string): string | undefined {
  const packageSection = text.split(/^\[/m).find((section) => section.startsWith("package]"));
  return packageSection === undefined ? undefined : TOML_VERSION.exec(packageSection)?.[1];
}

function cargoLockVersion(text: string): string | undefined {
  return LOCK_ENTRY.exec(text)?.[2];
}

export function readVersions(read: (file: string) => string): Versions {
  return {
    root: jsonVersion(read(FILES.root)),
    package: jsonVersion(read(FILES.package)),
    tauriConf: jsonVersion(read(FILES.tauriConf)),
    cargoToml: cargoTomlVersion(read(FILES.cargoToml)),
    cargoLock: cargoLockVersion(read(FILES.cargoLock)),
  };
}

export function versionProblems(versions: Versions, expected: string | undefined = versions.root): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(FILES) as (keyof Versions)[]) {
    const found = versions[key];
    if (found === undefined) problems.push(`${FILES[key]}: version not found`);
    else if (found !== expected) problems.push(`${FILES[key]}: version ${found} differs from ${expected ?? "?"}`);
  }
  return problems;
}

export function setVersion(files: Record<string, string>, version: string): Record<string, string> {
  const replaceJson = (text: string): string => text.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`);
  const replaceToml = (text: string): string => text.replace(/^(version = ")[^"]+(")$/m, `$1${version}$2`);
  return {
    [FILES.package]: replaceJson(files[FILES.package] ?? ""),
    [FILES.tauriConf]: replaceJson(files[FILES.tauriConf] ?? ""),
    [FILES.cargoToml]: replaceToml(files[FILES.cargoToml] ?? ""),
    [FILES.cargoLock]: (files[FILES.cargoLock] ?? "").replace(LOCK_ENTRY, `$1${version}$3`),
  };
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  const read = (file: string): string => readFileSync(join(root, file), "utf8");
  const setIndex = process.argv.indexOf("--set");
  const next = setIndex === -1 ? undefined : process.argv[setIndex + 1];
  if (next !== undefined) {
    const updated = setVersion(Object.fromEntries(Object.values(FILES).map((file) => [file, read(file)])), next);
    for (const [file, text] of Object.entries(updated)) writeFileSync(join(root, file), text);
  }
  const problems = versionProblems(readVersions(read), next);
  for (const problem of problems) console.error(problem);
  console.log(`desktop:version: ${problems.length === 0 ? "in lockstep" : `${String(problems.length)} problem(s)`}`);
  process.exit(problems.length === 0 ? 0 : 1);
}
