import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import adapters from "../packages/adapters/package.json";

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

if (import.meta.main) {
  const directory = process.argv[2];
  if (directory === "--install") {
    const result = Bun.spawnSync(["sh", join(import.meta.dir, "install-runtime.sh"), runtimeVersion()], {
      stdio: ["inherit", "inherit", "inherit"],
    });
    process.exit(result.exitCode);
  }
  if (directory === undefined) throw new Error("release directory or --install is required");
  packageRuntime(directory);
}
