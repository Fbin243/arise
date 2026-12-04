import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { detectInstallation } from "../packages/server/src/upgrade/installation.js";
import { runtimeFixture } from "./runtime-fixture";
import { packageRuntime } from "./runtime-release";

const script = join(import.meta.dir, "install.sh");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(root = tmpdir()): string {
  const dir = realpathSync(mkdtempSync(join(root, "arise-install-")));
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

function release(
  version: string,
  listed = true,
  metadata: "valid" | "missing" | "malformed" = "valid",
  binary = '#!/bin/sh\necho "arise fake"\n',
): string {
  const base = temp();
  const stem = `arise-${version}-${platform()}`;
  const staging = join(base, "staging", stem);
  mkdirSync(staging, { recursive: true });
  writeFileSync(join(staging, "arise"), binary);
  chmodSync(join(staging, "arise"), 0o755);
  packageRuntime(staging);
  if (metadata === "missing") rmSync(join(staging, "opencode-version"));
  if (metadata === "malformed") writeFileSync(join(staging, "opencode-version"), "bad\nbad\n");
  runtimeFixture(base);
  const out = join(base, `v${version}`);
  mkdirSync(out, { recursive: true });
  const tarball = join(out, `${stem}.tar.gz`);
  const packed = Bun.spawnSync(["tar", "-czf", tarball, "-C", join(base, "staging"), stem]);
  expect(packed.exitCode).toBe(0);
  const line = listed ? `${sha256(tarball)}  ${stem}.tar.gz\n` : `${"0".repeat(64)}  other.tar.gz\n`;
  writeFileSync(join(out, "SHA256SUMS"), line);
  return base;
}

function install(env: Record<string, string>, timeout?: number) {
  return Bun.spawnSync(["sh", script], {
    env: {
      PATH: process.env["PATH"] ?? "/usr/bin:/bin",
      HOME: temp(),
      ARISE_OPENCODE_RELEASE_BASE: env["ARISE_RELEASE_BASE"] ?? `file://${temp()}`,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
    timeout,
  });
}

describe("install.sh", () => {
  it("uses canonical temporary fixture paths through symlinked roots", () => {
    const root = temp();
    const link = join(temp(), "linked-root");
    symlinkSync(root, link);
    const dir = temp(link);
    expect(dir).toBe(realpathSync(dir));
    expect(dirname(dir)).toBe(root);
  });

  it("is valid POSIX shell", () => {
    const res = Bun.spawnSync(["sh", "-n", script], { stderr: "pipe" });
    expect(res.stderr.toString()).toBe("");
    expect(res.exitCode).toBe(0);
  });

  it("installs a verified release into the install directory", () => {
    const base = release("1.2.3");
    const home = temp();
    const dir = join(home, "bin");
    const res = install({ HOME: home, ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "v1.2.3", ARISE_INSTALL_DIR: dir });
    expect(res.exitCode).toBe(0);
    expect(existsSync(join(dir, "arise"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, ".arise-install.json"), "utf8"))).toEqual({
      schema: 1,
      source: "install.sh",
      version: "1.2.3",
    });
    expect(statSync(join(dir, ".arise-install.json")).mode & 0o777).toBe(0o600);
    expect(
      detectInstallation({
        runtime: "compiled",
        execPath: join(dir, "arise"),
        parentPid: undefined,
        homeDir: home,
        platform: process.platform,
        arch: process.arch,
        uid: process.getuid?.(),
      }),
    ).toMatchObject({ kind: "standalone-binary", canApply: true, reason: "ok" });
    expect(
      Bun.spawnSync([join(dir, "arise")])
        .stdout.toString()
        .trim(),
    ).toBe("arise fake");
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
    const result = install({ ARISE_RELEASE_BASE: `file://${base}`, PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}` }, 90_000);
    expect({
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }).toMatchObject({ code: 0, stdout: expect.stringContaining("installed arise fake") });
  }, 120_000);

  it("requires runtime metadata and a verified runtime before replacing an existing arise", () => {
    for (const metadata of ["valid", "missing", "malformed"] as const) {
      const base = release("1.2.3", true, metadata);
      const dir = join(temp(), "bin");
      mkdirSync(dir);
      writeFileSync(join(dir, "arise"), "previous arise");
      writeFileSync(join(dir, ".arise-install.json"), "previous marker");
      const home = temp();
      const result = install({
        HOME: home,
        ARISE_RELEASE_BASE: `file://${base}`,
        ARISE_VERSION: "1.2.3",
        ARISE_INSTALL_DIR: dir,
        ARISE_OPENCODE_RELEASE_BASE: `file://${temp()}`,
      });
      expect(result.exitCode).toBe(1);
      expect(readFileSync(join(dir, "arise"), "utf8")).toBe("previous arise");
      expect(readFileSync(join(dir, ".arise-install.json"), "utf8")).toBe("previous marker");
      expect(existsSync(join(home, ".local/share/arise/runtime"))).toBe(false);
    }
  });

  it("reinstalls with the exact current marker and no temporary files left behind", () => {
    const dir = join(temp(), "bin");
    for (const version of ["1.2.3", "1.2.4-rc.1"]) {
      const base = release(version);
      expect(install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: version, ARISE_INSTALL_DIR: dir }).exitCode).toBe(0);
      expect(JSON.parse(readFileSync(join(dir, ".arise-install.json"), "utf8"))).toEqual({ schema: 1, source: "install.sh", version });
      expect(readdirSync(dir).sort()).toEqual([".arise-install.json", "arise"]);
    }
  });

  it.each(["arise", ".arise-install.json"])("refuses unsafe %s destinations without changing their targets", (name) => {
    const base = release("1.2.3");
    for (const kind of ["file-link", "dangling-link", "directory"]) {
      const dir = temp();
      const target = join(temp(), "target");
      if (kind === "file-link") writeFileSync(target, "untouched");
      if (kind === "directory") mkdirSync(join(dir, name));
      else symlinkSync(target, join(dir, name));
      const result = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "1.2.3", ARISE_INSTALL_DIR: dir });
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain(kind === "directory" ? "not a regular file" : "is a symlink");
      if (kind === "file-link") expect(readFileSync(target, "utf8")).toBe("untouched");
      if (kind === "dangling-link") expect(existsSync(target)).toBe(false);
    }
  });

  it("refuses a symlink install directory without populating its target", () => {
    const base = release("1.2.3");
    const dir = temp();
    const link = join(temp(), "bin");
    symlinkSync(dir, link);
    const result = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "1.2.3", ARISE_INSTALL_DIR: link });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("install directory is a symlink");
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each([
    ["stage", false],
    ["stage", true],
    ["binary", false],
    ["binary", true],
    ["marker", false],
    ["marker", true],
  ] as const)("preserves the binary and marker on %s failure with existing=%s", (failure, existing) => {
    const base = release("1.2.3");
    const dir = temp();
    if (existing) {
      const binary = join(dir, "arise");
      writeFileSync(binary, "previous arise");
      chmodSync(binary, 0o751);
      writeFileSync(join(dir, ".arise-install.json"), "previous marker");
    }
    const bin = temp();
    const command = failure === "stage" ? "mktemp" : "mv";
    const real = Bun.which(command);
    if (real === null) throw new Error(`${command} is required`);
    const match = { stage: "*.arise-marker.*", binary: "*.arise.??????*", marker: "*.arise-marker.*" }[failure];
    writeFileSync(join(bin, command), `#!/bin/sh\ncase "$*" in ${match}) exit 1 ;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const result = install({
      PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}`,
      ARISE_RELEASE_BASE: `file://${base}`,
      ARISE_VERSION: "1.2.3",
      ARISE_INSTALL_DIR: dir,
    });
    expect(result.exitCode).toBe(1);
    expect(readdirSync(dir).sort()).toEqual(existing ? [".arise-install.json", "arise"] : []);
    if (existing) {
      expect(readFileSync(join(dir, "arise"), "utf8")).toBe("previous arise");
      expect(statSync(join(dir, "arise")).mode & 0o777).toBe(0o751);
      expect(readFileSync(join(dir, ".arise-install.json"), "utf8")).toBe("previous marker");
    }
  });

  it.each(["directory", "arise", ".arise-install.json"])(
    "rejects foreign ownership of %s before publishing either file",
    (name) => {
      const base = release("1.2.3");
      const home = temp();
      const runtimeDir = join(home, ".local/share/arise/runtime");
      mkdirSync(runtimeDir, { recursive: true });
      writeFileSync(join(runtimeDir, "opencode"), readFileSync(join(base, "runtime staging", "opencode")), { mode: 0o755 });
      const dir = temp();
      writeFileSync(join(dir, "arise"), "previous arise");
      writeFileSync(join(dir, ".arise-install.json"), "previous marker");
      const path = name === "directory" ? dir : join(dir, name);
      const bin = temp();
      const stat = Bun.which("stat");
      if (stat === null) throw new Error("stat is required");
      writeFileSync(
        join(bin, "stat"),
        `#!/bin/sh\nfor arg do\n  if [ "$arg" = "${path}" ]; then echo 999999; exit 0; fi\ndone\nexec "${stat}" "$@"\n`,
        { mode: 0o755 },
      );
      const result = install({
        HOME: home,
        PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}`,
        ARISE_RELEASE_BASE: `file://${base}`,
        ARISE_OPENCODE_RELEASE_BASE: `file://${temp()}`,
        ARISE_VERSION: "1.2.3",
        ARISE_INSTALL_DIR: dir,
      });
      expect(result.exitCode).toBe(1);
      expect(result.stdout.toString()).toContain("using OpenCode");
      expect(result.stderr.toString()).toContain(`${name === "directory" ? "install directory" : path} is not user-owned`);
      expect(readFileSync(join(dir, "arise"), "utf8")).toBe("previous arise");
      expect(readFileSync(join(dir, ".arise-install.json"), "utf8")).toBe("previous marker");
      expect(readdirSync(dir).sort()).toEqual([".arise-install.json", "arise"]);
    },
    30000,
  );

  it("does not publish a marker or replace the previous binary when the executable check fails", () => {
    const base = release("1.2.3", true, "valid", "#!/bin/sh\nexit 1\n");
    const dir = temp();
    writeFileSync(join(dir, "arise"), "previous arise");
    writeFileSync(join(dir, ".arise-install.json"), "previous marker");
    const result = install({ ARISE_RELEASE_BASE: `file://${base}`, ARISE_VERSION: "1.2.3", ARISE_INSTALL_DIR: dir });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("binary version check failed");
    expect(readFileSync(join(dir, "arise"), "utf8")).toBe("previous arise");
    expect(readFileSync(join(dir, ".arise-install.json"), "utf8")).toBe("previous marker");
    expect(readdirSync(dir).sort()).toEqual([".arise-install.json", "arise"]);
  });

  it("shares one user runtime across different arise installation directories", () => {
    const base = release("1.2.3");
    const home = temp();
    for (const dir of [join(temp(), "first bin"), join(temp(), "second bin")]) {
      const result = install({
        HOME: home,
        ARISE_RELEASE_BASE: `file://${base}`,
        ARISE_VERSION: "1.2.3",
        ARISE_INSTALL_DIR: dir,
      });
      expect(result.exitCode).toBe(0);
      expect(existsSync(join(dir, "arise"))).toBe(true);
      expect(existsSync(join(dir, "opencode"))).toBe(false);
    }
    expect(existsSync(join(home, ".local/share/arise/runtime/opencode"))).toBe(true);
  });
});
