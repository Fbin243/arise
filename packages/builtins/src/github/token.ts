import { execa } from "execa";

export async function resolveGithubToken(): Promise<string> {
  const r = await execa("gh", ["auth", "token"], { reject: false });
  return r.exitCode === 0 ? r.stdout.trim() : "";
}
