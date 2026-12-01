import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const launcher = new URL("./run-bun.sh", import.meta.url).pathname;
const minimalPath = "/no-bun-for-verification-test";

async function installation(directory: string): Promise<string> {
  const bin = join(directory, "bin");
  await mkdir(bin, { recursive: true });
  await symlink(process.execPath, join(bin, "bun"));
  return bin;
}

test("verification resolves the default user installation outside the daemon PATH and supports child bun commands", async () => {
  const home = await mkdtemp(join(tmpdir(), "arise-bun-home-"));
  try {
    await installation(join(home, ".bun"));
    const result = Bun.spawnSync(["/bin/sh", launcher, "-e", 'process.stdout.write(Bun.spawnSync(["bun", "--version"]).stdout)'], {
      env: { HOME: home, PATH: minimalPath },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString().trim()).toBe(Bun.version);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);

test("verification honors BUN_INSTALL and existing PATH installations", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-bun-custom-"));
  try {
    const bin = await installation(join(root, "custom"));
    for (const env of [
      { HOME: root, PATH: minimalPath, BUN_INSTALL: join(root, "custom") },
      { HOME: root, PATH: `${bin}:${minimalPath}`, BUN_INSTALL: join(root, "missing") },
    ]) {
      const result = Bun.spawnSync(["/bin/sh", launcher, "--version"], { env, stdout: "pipe", stderr: "pipe" });
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString().trim()).toBe(Bun.version);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

test("verification fails explicitly without installing anything when Bun is absent", async () => {
  const home = await mkdtemp(join(tmpdir(), "arise-bun-absent-"));
  try {
    const result = Bun.spawnSync(["/bin/sh", launcher, "install", "--frozen-lockfile"], {
      env: { HOME: home, PATH: minimalPath },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(127);
    expect(result.stderr.toString()).toContain("Bun is unavailable");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);

test("every configured repository verification command uses the Bun launcher", async () => {
  const config = await Bun.file(new URL("../.arise/config.yaml", import.meta.url)).text();
  const commands = config
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("run:"));
  expect(commands).toEqual([
    "run: sh scripts/run-bun.sh install --frozen-lockfile",
    "run: sh scripts/run-bun.sh run lint",
    "run: sh scripts/run-bun.sh run format:check",
    "run: sh scripts/run-bun.sh run typecheck",
    "run: sh scripts/run-bun.sh run build",
    "run: sh scripts/run-bun.sh test",
  ]);
  expect(config).toContain("run: sh scripts/run-bun.sh test\n          timeoutMs: 1800000\n          serial: true");
});
