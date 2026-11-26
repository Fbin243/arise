import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containerArgs, localLinuxBuild, snapshot } from "./local-linux-build.ts";

function command(root: string, args: string[]): string {
  const result = Bun.spawnSync(args, { cwd: root, timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}

function fixture(root: string): void {
  command(root, ["git", "init"]);
  command(root, ["git", "config", "user.name", "Build Test"]);
  command(root, ["git", "config", "user.email", "build@example.test"]);
  writeFileSync(join(root, "source.ts"), "export const value = 1;\n");
  writeFileSync(join(root, ".env"), "PRIVATE_FIXTURE=not-a-secret\n");
  mkdirSync(join(root, ".arise"));
  writeFileSync(join(root, ".arise/config.yaml"), "test: true\n");
  command(root, ["git", "add", "."]);
  command(root, ["git", "-c", "core.hooksPath=/dev/null", "commit", "-m", "test: fixture"]);
}

test("snapshot uses exact clean committed HEAD and excludes untracked and tracked configuration", () => {
  const root = mkdtempSync(join(tmpdir(), "local-linux-test-"));
  try {
    fixture(root);
    writeFileSync(join(root, "untracked.txt"), "not archived");
    const revision = snapshot(root, join(root, "source.tar"));
    expect(revision).toBe(command(root, ["git", "rev-parse", "HEAD"]).trim());
    const files = command(root, ["tar", "-tf", join(root, "source.tar")]);
    expect(files.trim()).toBe("source.ts");
    mkdirSync(join(root, "extracted"));
    command(root, ["tar", "-xf", join(root, "source.tar"), "-C", join(root, "extracted")]);
    expect(readFileSync(join(root, "extracted/source.ts"), "utf8")).toContain("value = 1");
    writeFileSync(join(root, "source.ts"), "export const value = 2;\n");
    expect(() => snapshot(root, join(root, "dirty.tar"))).toThrow("uncommitted");
    command(root, ["git", "add", "source.ts"]);
    expect(() => snapshot(root, join(root, "staged.tar"))).toThrow("uncommitted");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plan is explicitly not a build, accepts dirty source and never invokes Docker", async () => {
  const root = mkdtempSync(join(tmpdir(), "local-linux-plan-test-"));
  try {
    fixture(root);
    writeFileSync(join(root, "source.ts"), "dirty");
    const plan = await localLinuxBuild(root, ["--plan"]);
    expect(plan).toContain("PLAN ONLY");
    expect(plan).toContain("working changes are not built");
    expect(plan).toContain('"releaseReady": false');
    expect(plan).toContain("NOT native performance validated");
    await expect(localLinuxBuild(root, [])).rejects.toThrow("uncommitted");
    await expect(localLinuxBuild(root, ["--publish"])).rejects.toThrow("usage");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("container receives only an immutable archive, an owned output directory and fixed nonsecret environment", () => {
  const prefix = ["docker", "--host", "unix:///local/docker.sock"];
  const args = containerArgs("/owned", "unique-image", { mode: "emulated-build-only", revision: "abc" }, prefix);
  expect(args.slice(0, 3)).toEqual(prefix);
  const mounts = args.filter((_, index) => args[index - 1] === "--mount");
  expect(mounts).toEqual([
    "type=bind,src=/owned/context/source.tar,dst=/input/source.tar,readonly",
    "type=bind,src=/owned/output,dst=/output",
  ]);
  expect(args).toContain("linux/amd64");
  expect(args).toContain("--init");
  expect(args).toContain("--cap-drop=ALL");
  expect(args).toContain("--security-opt=no-new-privileges");
  expect(args).not.toContain("--privileged");
  expect(mounts.join(" ")).not.toContain("docker.sock");
  expect(args.join(" ")).not.toContain("--env-file");
  expect(args.filter((_, index) => args[index - 1] === "--env")).toEqual([
    "HOME=/tmp/home",
    "CARGO_HOME=/tmp/cargo",
    "CI=true",
    "APPIMAGE_EXTRACT_AND_RUN=1",
  ]);
});

test("remote endpoint rejection occurs before info, image building or container execution", async () => {
  const root = mkdtempSync(join(tmpdir(), "local-linux-remote-test-"));
  try {
    fixture(root);
    const calls: string[][] = [];
    await expect(
      localLinuxBuild(root, ["--emulated-build-only"], {
        environment: { DOCKER_HOST: "ssh://user:private@example.test" },
        runner: (args) => {
          calls.push(args);
          throw new Error("unexpected Docker command");
        },
      }),
    ).rejects.toThrow("remote Docker endpoints are refused");
    expect(calls).toEqual([]);
    await expect(
      localLinuxBuild(root, ["--emulated-build-only"], {
        environment: { DOCKER_CONTEXT: "remote", DOCKER_HOST: "unix:///local/docker.sock" },
        runner: (args) => {
          calls.push(args);
          return JSON.stringify("tcp://user:private@example.test:2376");
        },
      }),
    ).rejects.toThrow("remote Docker endpoints are refused");
    expect(calls).toEqual([["docker", "context", "inspect", "remote", "--format", "{{json .Endpoints.docker.Host}}"]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
