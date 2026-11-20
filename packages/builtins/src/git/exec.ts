import { execa } from "execa";

export function git(cwd: string, args: string[], reject = true) {
  return execa("git", args, { cwd, reject });
}

export async function porcelain(dir: string): Promise<string> {
  return (await git(dir, ["status", "--porcelain"], false)).stdout;
}

export async function isDirty(dir: string): Promise<boolean> {
  return (await porcelain(dir)).trim() !== "";
}
