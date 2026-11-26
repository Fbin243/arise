import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { archivePaths, buildManifest, buildMode, completedManifest, requireClean } from "./local-linux-policy.ts";
import { loggedCommand } from "./local-linux-process.ts";
import { dockerCommand, type DockerRunner, type LocalDocker, resolveLocalDocker } from "./local-linux-docker.ts";

function git(root: string, args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, timeout: 30_000 });
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.toString()}`);
  return result.stdout.toString();
}

export function snapshot(root: string, destination: string): string {
  requireClean(git(root, ["status", "--porcelain", "--untracked-files=no"]));
  const revision = git(root, ["rev-parse", "HEAD"]).trim();
  const paths = archivePaths(git(root, ["ls-tree", "-rz", "--name-only", revision]).split("\0").filter(Boolean));
  if (paths.length === 0) throw new Error("no committed source");
  git(root, ["archive", "--format=tar", `--output=${destination}`, revision, "--", ...paths]);
  requireClean(git(root, ["status", "--porcelain", "--untracked-files=no"]));
  return revision;
}

function daemonArchitecture(docker: LocalDocker, runner: DockerRunner): string {
  return runner([...docker.prefix, "info", "--format", "{{.Architecture}}"], docker.environment).trim();
}

export function containerArgs(directory: string, name: string, build: { mode: string; revision: string }, prefix: string[]): string[] {
  return [
    ...prefix,
    "run",
    "--rm",
    "--name",
    name,
    "--platform",
    "linux/amd64",
    "--init",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user",
    `${String(process.getuid?.() ?? 1000)}:${String(process.getgid?.() ?? 1000)}`,
    "--mount",
    `type=bind,src=${join(directory, "context/source.tar")},dst=/input/source.tar,readonly`,
    "--mount",
    `type=bind,src=${join(directory, "output")},dst=/output`,
    "--env",
    "HOME=/tmp/home",
    "--env",
    "CARGO_HOME=/tmp/cargo",
    "--env",
    "CI=true",
    "--env",
    "APPIMAGE_EXTRACT_AND_RUN=1",
    name,
    "sh",
    "-eu",
    "-c",
    `mkdir -p /tmp/work /tmp/home; tar -xf /input/source.tar -C /tmp/work; cd /tmp/work; exec bun scripts/local-linux-container.ts ${build.mode} ${build.revision}`,
  ];
}

export async function localLinuxBuild(
  root: string,
  args: string[],
  discovery: { environment?: Record<string, string | undefined>; runner?: DockerRunner } = {},
): Promise<string> {
  if (args.some((arg) => !["--plan", "--emulated-build-only"].includes(arg)))
    throw new Error("usage: build:linux:local [--plan] [--emulated-build-only]");
  if (args.includes("--plan")) {
    return JSON.stringify(
      {
        ...buildManifest("plan-only", git(root, ["rev-parse", "HEAD"]).trim()),
        source: "PLAN ONLY: working changes are not built; actual execution requires clean committed HEAD",
      },
      null,
      2,
    );
  }
  requireClean(git(root, ["status", "--porcelain", "--untracked-files=no"]));
  const runner = discovery.runner ?? dockerCommand;
  const docker = resolveLocalDocker(discovery.environment ?? Bun.env, runner);
  const mode = buildMode(
    { platform: process.platform, arch: process.arch, daemonArch: daemonArchitecture(docker, runner) },
    args.includes("--emulated-build-only"),
  );
  const directory = mkdtempSync(join(tmpdir(), "local-linux-build-"));
  chmodSync(directory, 0o700);
  mkdirSync(join(directory, "context"), { mode: 0o700 });
  mkdirSync(join(directory, "output"), { mode: 0o700 });
  const name = `arise-build-${crypto.randomUUID()}`;
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const revision = snapshot(root, join(directory, "context/source.tar"));
    const dockerfile = git(root, ["show", `${revision}:tools/container/Dockerfile`]);
    writeFileSync(join(directory, "context/Dockerfile"), dockerfile);
    writeFileSync(join(directory, "output/build-status.json"), JSON.stringify(buildManifest(mode, revision), null, 2));
    await loggedCommand(
      {
        args: [...docker.prefix, "build", "--platform", "linux/amd64", "--tag", name, join(directory, "context")],
        environment: docker.environment,
        cwd: root,
        log: join(directory, "image.log"),
        timeoutMs: 1_800_000,
      },
      controller.signal,
    );
    await loggedCommand(
      {
        args: containerArgs(directory, name, { mode, revision }, docker.prefix),
        environment: docker.environment,
        cwd: root,
        log: join(directory, "build.log"),
        timeoutMs: 5_400_000,
      },
      controller.signal,
    );
    return `${directory}\n${completedManifest(readFileSync(join(directory, "output/build-status.json"), "utf8"), mode, revision)}`;
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    Bun.spawnSync([...docker.prefix, "rm", "--force", name], { env: docker.environment, timeout: 15_000 });
    Bun.spawnSync([...docker.prefix, "image", "rm", name], { env: docker.environment, timeout: 15_000 });
    rmSync(join(directory, "context"), { recursive: true, force: true });
    process.stderr.write(`Local build logs/output retained at ${directory}\n`);
  }
}

if (import.meta.main) {
  try {
    process.stdout.write(`${await localLinuxBuild(resolve(import.meta.dir, ".."), process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
