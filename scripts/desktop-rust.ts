import { resolve } from "node:path";

const crate = resolve(import.meta.dir, "../packages/desktop/src-tauri");

export const CHECK_ENV = { TAURI_CONFIG: JSON.stringify({ bundle: { externalBin: [] } }) };

export const STEPS: readonly (readonly string[])[] = [
  ["cargo", "fmt", "--check"],
  ["cargo", "clippy", "--locked", "--all-targets", "--", "-D", "warnings"],
  ["cargo", "test", "--locked"],
];

export function runSteps(steps: readonly (readonly string[])[], cwd: string, env: Record<string, string>): number {
  for (const step of steps) {
    const res = Bun.spawnSync([...step], { cwd, env: { ...Bun.env, ...env }, stdout: "inherit", stderr: "inherit" });
    if (res.exitCode !== 0) return res.exitCode ?? 1;
  }
  return 0;
}

if (import.meta.main) process.exit(runSteps(STEPS, crate, CHECK_ENV));
