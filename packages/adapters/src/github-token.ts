import { execa } from "execa";

export async function resolveGithubToken(): Promise<string | undefined> {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  const r = await execa("gh", ["auth", "token"], { reject: false });
  return r.exitCode === 0 && r.stdout.trim() !== "" ? r.stdout.trim() : undefined;
}
