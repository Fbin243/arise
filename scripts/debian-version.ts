import { chmodSync, chownSync, copyFileSync, lstatSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/;

export function debianVersion(version: string): string {
  if (VERSION.exec(version)?.[0] !== version) throw new Error(`unsupported release version: ${version}`);
  return version.replace("-rc.", "~rc.");
}

function command(args: string[]): string {
  const result = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe", timeout: 120_000 });
  if (result.exitCode !== 0) {
    throw new Error(`${args[0]} failed: ${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString().trim();
}

export function normalizeDeb(file: string, version: string): void {
  const expected = debianVersion(version);
  if (process.platform !== "linux") throw new Error("Debian normalization requires Linux");
  const path = resolve(file);
  const stat = lstatSync(path);
  if (!stat.isFile() || !path.endsWith(".deb")) throw new Error("expected a regular .deb file");
  const actual = command(["dpkg-deb", "--field", path, "Version"]);
  if (actual === expected) return;
  if (actual !== version) throw new Error(`Debian version ${actual} does not match ${version} or ${expected}`);
  const temporary = mkdtempSync(join(dirname(path), ".debian-version-"));
  try {
    const output = join(temporary, "package.deb");
    copyFileSync(path, output);
    command(["python3", join(import.meta.dir, "debian-control.py"), output, version, expected]);
    const found = command(["dpkg-deb", "--field", output, "Version"]);
    if (found !== expected) throw new Error(`repacked Debian version ${found} does not match ${expected}`);
    chownSync(output, stat.uid, stat.gid);
    chmodSync(output, stat.mode);
    renameSync(output, path);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const [version, ...files] = process.argv.slice(2);
    if (version === undefined || files.length === 0) throw new Error("usage: bun scripts/debian-version.ts <version> <deb>...");
    for (const file of files) normalizeDeb(file, version);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
