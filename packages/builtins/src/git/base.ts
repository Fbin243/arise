import { git } from "./exec.js";

export const AUTO_BASE = "auto";

export async function resolveBase(dir: string, base: string): Promise<string> {
  if (base !== AUTO_BASE) return base;
  const head = await git(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], false);
  if (head.exitCode === 0 && head.stdout.startsWith("origin/")) return head.stdout.slice("origin/".length);
  for (const candidate of ["main", "master"]) {
    const found = await git(dir, ["rev-parse", "--verify", "--quiet", `origin/${candidate}`], false);
    if (found.exitCode === 0) return candidate;
  }
  return "main";
}

export async function baseRef(dir: string, base: string): Promise<string> {
  const name = await resolveBase(dir, base);
  const r = await git(dir, ["rev-parse", "--verify", "--quiet", `origin/${name}`], false);
  return r.exitCode === 0 ? `origin/${name}` : name;
}
