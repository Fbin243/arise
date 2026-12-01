import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import adapters from "../packages/adapters/package.json";
import { executableVersion } from "../packages/adapters/src/runtime-opencode/server.js";

export function runtimeVersion(): string {
  const version = adapters.dependencies["@opencode/client"];
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("OpenCode client must have an exact release version");
  return version;
}

export function packageRuntime(directory: string): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "opencode-version"), `${runtimeVersion()}\n`);
  copyFileSync(join(import.meta.dir, "install-runtime.sh"), join(directory, "install-runtime.sh"));
}

export function requireRuntime(binary: string): void {
  const result = Bun.spawnSync([binary, "--version"], { timeout: 10_000, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0 || executableVersion(result.stdout.toString()) !== runtimeVersion()) {
    throw new Error(`required managed OpenCode ${runtimeVersion()} is unavailable; runtime acceptance cannot be skipped`);
  }
}

if (import.meta.main) {
  const directory = process.argv[2];
  if (directory === "--check") {
    requireRuntime(join(homedir(), ".local/share/arise/runtime/opencode"));
    process.exit(0);
  }
  if (directory === "--install") {
    const result = Bun.spawnSync(["sh", join(import.meta.dir, "install-runtime.sh"), runtimeVersion()], {
      stdio: ["inherit", "inherit", "inherit"],
    });
    process.exit(result.exitCode);
  }
  if (directory === undefined) throw new Error("release directory or --install is required");
  packageRuntime(directory);
}
