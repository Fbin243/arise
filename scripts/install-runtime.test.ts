import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, test } from "bun:test";
import { runtimeFixture } from "./runtime-fixture";
import { runtimeVersion } from "./runtime-release";

const dirs: string[] = [];
const script = join(import.meta.dir, "install-runtime.sh");

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}, 30_000);

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise runtime "));
  dirs.push(dir);
  return dir;
}

function setup(version = runtimeVersion()) {
  const base = temp();
  const home = temp();
  const files = runtimeFixture(base, version);
  const target = join(home, ".local/share/arise/runtime/opencode");
  const env = { HOME: home, PATH: process.env["PATH"] ?? "/usr/bin:/bin", ARISE_OPENCODE_RELEASE_BASE: pathToFileURL(base).href };
  return { ...files, base, home, target, env };
}

function run(env: Record<string, string>, version = runtimeVersion()) {
  return Bun.spawnSync(["sh", script, version], { env, stdout: "pipe", stderr: "pipe" });
}

function seed(target: string, version: string): void {
  mkdirSync(join(target, ".."), { recursive: true });
  writeFileSync(target, `#!/bin/sh\necho '${version}'\n`);
  chmodSync(target, 0o755);
}

test("installs once per user without touching a personal PATH binary and reuses the exact version offline", () => {
  const fixture = setup();
  const bin = temp();
  seed(join(bin, "opencode"), "personal");
  const env = { ...fixture.env, PATH: `${bin}:${fixture.env.PATH}` };
  expect(run(env).exitCode).toBe(0);
  expect(Bun.spawnSync([fixture.target, "--version"]).stdout.toString().trim()).toBe(runtimeVersion());
  expect(
    Bun.spawnSync([join(bin, "opencode"), "--version"])
      .stdout.toString()
      .trim(),
  ).toBe("personal");
  expect(run({ ...env, ARISE_OPENCODE_RELEASE_BASE: "file:///nonexistent" }).exitCode).toBe(0);
  expect(readdirSync(join(fixture.target, ".."))).toEqual(["opencode"]);
  expect(existsSync(join(fixture.home, ".arise"))).toBe(false);
}, 30_000);

test("refuses wrong binary versions and bad checksums without changing an existing runtime", () => {
  for (const mode of ["version", "checksum", "duplicate", "missing"] as const) {
    const fixture = setup(mode === "version" ? "9.9.9" : runtimeVersion());
    seed(fixture.target, "old");
    const previous = readFileSync(fixture.target, "utf8");
    if (mode === "checksum") writeFileSync(fixture.archive, "corrupt");
    if (mode === "duplicate") writeFileSync(fixture.sums, readFileSync(fixture.sums, "utf8").repeat(2));
    if (mode === "missing") writeFileSync(fixture.sums, "");
    expect(run(fixture.env).exitCode).toBe(1);
    expect(readFileSync(fixture.target, "utf8")).toBe(previous);
    expect(readdirSync(join(fixture.target, ".."))).toEqual(["opencode"]);
  }
}, 30_000);

test("installs and reuses the official labelled executable version without accepting extra output", () => {
  const fixture = setup(`opencode v${runtimeVersion()}`);
  expect(run(fixture.env).exitCode).toBe(0);
  expect(run({ ...fixture.env, ARISE_OPENCODE_RELEASE_BASE: "file:///nonexistent" }).exitCode).toBe(0);
  const previous = readFileSync(fixture.target, "utf8");
  for (const output of [`opencode v${runtimeVersion()}\nbad`, "opencode v9.9.9", `other v${runtimeVersion()}`]) {
    runtimeFixture(fixture.base, output);
    seed(fixture.target, "old");
    expect(run(fixture.env).exitCode).toBe(1);
    expect(readFileSync(fixture.target, "utf8")).toContain("old");
  }
  expect(previous).toContain(`opencode v${runtimeVersion()}`);
}, 30_000);

test("failed fresh installs create no user runtime files and reject malformed versions and runtime selections", () => {
  const fixture = setup("9.9.9");
  expect(run(fixture.env).exitCode).toBe(1);
  expect(existsSync(join(fixture.home, ".local"))).toBe(false);
  for (const version of ["", "2.3.2\nbad", "../2.3.2", "latest"]) expect(run(fixture.env, version).exitCode).not.toBe(0);
  expect(run({ ...fixture.env, ARISE_AGENT_RUNTIME: "other" }).stderr.toString()).toContain("unsupported agent runtime");
}, 30_000);

test("rejects unsupported platforms and runtime symlinks without modifying their targets", () => {
  const fixture = setup();
  const bin = temp();
  seed(join(bin, "uname"), "unsupported");
  expect(run({ ...fixture.env, PATH: `${bin}:${fixture.env.PATH}` }).stderr.toString()).toContain("unsupported operating system");
  writeFileSync(join(bin, "uname"), '#!/bin/sh\nif [ "$1" = "-s" ]; then echo Linux; else echo unsupported; fi\n');
  expect(run({ ...fixture.env, PATH: `${bin}:${fixture.env.PATH}` }).stderr.toString()).toContain("unsupported architecture");
  mkdirSync(join(fixture.target, ".."), { recursive: true });
  const personal = join(temp(), "personal");
  seed(personal, "personal");
  symlinkSync(personal, fixture.target);
  expect(run(fixture.env).stderr.toString()).toContain("refusing symlink");
  expect(readFileSync(personal, "utf8")).toContain("personal");
}, 30_000);

test("extracts the Linux tarball without writing archive paths into the user's home", () => {
  const fixture = setup();
  runtimeFixture(fixture.base, runtimeVersion(), "linux");
  const bin = temp();
  writeFileSync(
    join(bin, "uname"),
    `#!/bin/sh\nif [ "$1" = "-s" ]; then echo Linux; else echo '${process.arch === "arm64" ? "aarch64" : "x86_64"}'; fi\n`,
  );
  chmodSync(join(bin, "uname"), 0o755);
  expect(run({ ...fixture.env, PATH: `${bin}:${fixture.env.PATH}` }).exitCode).toBe(0);
  expect(readdirSync(join(fixture.target, ".."))).toEqual(["opencode"]);
}, 30_000);

test("concurrent installers converge on one complete shared executable", async () => {
  const fixture = setup();
  const children = Array.from({ length: 3 }, () =>
    Bun.spawn(["sh", script, runtimeVersion()], { env: fixture.env, stdout: "ignore", stderr: "pipe" }),
  );
  expect(await Promise.all(children.map((child) => child.exited))).toEqual([0, 0, 0]);
  expect(Bun.spawnSync([fixture.target, "--version"]).stdout.toString().trim()).toBe(runtimeVersion());
  expect(readdirSync(join(fixture.target, ".."))).toEqual(["opencode"]);
}, 30_000);
