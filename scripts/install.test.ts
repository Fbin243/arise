import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";

const script = join(import.meta.dir, "install.sh");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-install-"));
  dirs.push(dir);
  return dir;
}

function platform(): string {
  const os = process.platform === "darwin" ? "darwin" : "linux";
  return `${os}-${process.arch === "arm64" ? "arm64" : "x64"}`;
}

function sha256(file: string): string {
  return new Bun.CryptoHasher("sha256").update(readFileSync(file)).digest("hex");
}

function release(version: string, listed = true): string {
  const base = temp();
  const stem = `arise-${version}-${platform()}`;
  const staging = join(base, "staging", stem);
  mkdirSync(staging, { recursive: true });
  writeFileSync(join(staging, "arise"), '#!/bin/sh\necho "arise fake"\n');
  chmodSync(join(staging, "arise"), 0o755);
  const out = join(base, `v${version}`);
  mkdirSync(out, { recursive: true });
  const tarball = join(out, `${stem}.tar.gz`);
  const packed = Bun.spawnSync(["tar", "-czf", tarball, "-C", join(base, "staging"), stem]);
  expect(packed.exitCode).toBe(0);
  const line = listed ? `${sha256(tarball)}  ${stem}.tar.gz\n` : `${"0".repeat(64)}  other.tar.gz\n`;
  writeFileSync(join(out, "SHA256SUMS"), line);
  return base;
}

function install(env: Record<string, string>) {
  return Bun.spawnSync(["sh", script], {
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: temp(), ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
}

describe("install.sh", () => {
  it("is valid POSIX shell", () => {
    const res = Bun.spawnSync(["sh", "-n", script], { stderr: "pipe" });
    expect(res.stderr.toString()).toBe("");
    expect(res.exitCode).toBe(0);
  });

  it("installs a verified release into the install directory", () => {
    const base = release("1.2.3");
    const dir = join(temp(), "bin");
    const res = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "v1.2.3", ARISE_INSTALL_DIR: dir });
    expect(res.exitCode).toBe(0);
    expect(existsSync(join(dir, "arise"))).toBe(true);
    expect(
      Bun.spawnSync([join(dir, "arise")])
        .stdout.toString()
        .trim(),
    ).toBe("arise fake");
    expect(JSON.parse(readFileSync(join(dir, ".arise-install.json"), "utf8"))).toEqual({
      schema: 1,
      source: "install.sh",
      version: "1.2.3",
    });
  });

  it("refuses a tarball that is missing from SHA256SUMS", () => {
    const base = release("1.2.3", false);
    const dir = join(temp(), "bin");
    const res = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "1.2.3", ARISE_INSTALL_DIR: dir });
    expect(res.exitCode).toBe(1);
    expect(res.stderr.toString()).toContain("not listed in SHA256SUMS");
    expect(existsSync(join(dir, "arise"))).toBe(false);
  });

  it("refuses a tarball whose checksum differs", () => {
    const base = release("1.2.3");
    writeFileSync(join(base, "v1.2.3", "SHA256SUMS"), `${"0".repeat(64)}  arise-1.2.3-${platform()}.tar.gz\n`);
    const dir = join(temp(), "bin");
    const res = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "1.2.3", ARISE_INSTALL_DIR: dir });
    expect(res.exitCode).toBe(1);
    expect(res.stderr.toString()).toContain("checksum mismatch");
    expect(existsSync(join(dir, "arise"))).toBe(false);
  });

  it("fails clearly when the release does not exist", () => {
    const base = temp();
    const res = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "9.9.9", ARISE_INSTALL_DIR: join(base, "bin") });
    expect(res.exitCode).toBe(1);
    expect(res.stderr.toString()).toContain("cannot download");
  });

  it("rejects malformed versions before downloading", () => {
    for (const version of ["1.2.3/other", "1.2.3-beta.1", "1.2.3\nbad", "1.2"]) {
      const res = install({ ARISE_VERSION: version });
      expect(res.exitCode).toBe(1);
      expect(res.stderr.toString()).toContain("invalid release version");
    }
  });

  it("rejects duplicate and malformed checksum entries", () => {
    const base = release("1.2.3");
    const checksums = join(base, "v1.2.3/SHA256SUMS");
    const line = readFileSync(checksums, "utf8");
    writeFileSync(checksums, line + line);
    expect(install({ ARISE_VERSION: "1.2.3", ARISE_RELEASE_BASE: `file://${base}` }).exitCode).toBe(1);
    writeFileSync(checksums, `invalid  arise-1.2.3-${platform()}.tar.gz\n`);
    const result = install({ ARISE_VERSION: "1.2.3", ARISE_RELEASE_BASE: `file://${base}` });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("invalid SHA256SUMS");
  });

  it("rejects unsupported operating systems and architectures", () => {
    const bin = temp();
    const uname = join(bin, "uname");
    writeFileSync(uname, '#!/bin/sh\nif [ "$1" = "-s" ]; then echo "$TEST_OS"; else echo "$TEST_ARCH"; fi\n');
    chmodSync(uname, 0o755);
    const env = {
      PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}`,
      TEST_OS: "Windows",
      TEST_ARCH: "x86_64",
      ARISE_VERSION: "1.2.3",
    };
    expect(install(env).stderr.toString()).toContain("unsupported operating system");
    expect(install({ ...env, TEST_OS: "Linux", TEST_ARCH: "riscv64" }).stderr.toString()).toContain("unsupported architecture");
  });

  it("resolves latest with a fake downloader before verifying the asset", () => {
    const base = release("1.2.3");
    const bin = temp();
    const curl = Bun.which("curl");
    if (curl === null) throw new Error("curl is required for installer tests");
    writeFileSync(
      join(bin, "curl"),
      `#!/bin/sh\ncase "$*" in\n  *releases/latest*) printf '%s' 'https://github.com/Fbin243/arise/releases/tag/v1.2.3' ;;\n  *) exec "${curl}" "$@" ;;\nesac\n`,
    );
    chmodSync(join(bin, "curl"), 0o755);
    const result = install({ ARISE_RELEASE_BASE: `file://${base}`, PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}` });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("installed arise fake");
  });
});
