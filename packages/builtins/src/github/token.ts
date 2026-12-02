import { runManagedCommand } from "@arise/sdk";

export async function resolveGithubToken(): Promise<string> {
  const binary = Bun.which("gh", { PATH: Bun.env["PATH"] ?? "" });
  if (binary === null) return "";
  const r = await runManagedCommand([binary, "auth", "token"], { reject: false });
  return r.exitCode === 0 ? r.stdout.trim() : "";
}
