import { runManagedCommand } from "@arise/sdk";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EVIDENCE_DIR } from "../evidence.js";

const WITHOUT_EVIDENCE = ["--", ".", `:(exclude)${EVIDENCE_DIR}`];

export function git(cwd: string, args: string[], reject = true) {
  return runManagedCommand(["git", ...args], { cwd, reject });
}

export async function ensureEvidenceDir(dir: string): Promise<void> {
  await mkdir(join(dir, EVIDENCE_DIR), { recursive: true });
  await writeFile(join(dir, EVIDENCE_DIR, ".gitignore"), "*\n");
}

export async function porcelain(dir: string): Promise<string> {
  return (await git(dir, ["status", "--porcelain", ...WITHOUT_EVIDENCE], false)).stdout;
}

export async function isDirty(dir: string): Promise<boolean> {
  return (await porcelain(dir)).trim() !== "";
}
