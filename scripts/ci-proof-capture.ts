import { createHash } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { CI_WORKFLOW, identity, labels, number, object, repository, sha, text } from "./ci-proof-data.js";

async function git(args: string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(`git identity capture failed: ${stderr}`);
  return stdout.trim();
}

export function capturedEvent(value: unknown, env: Record<string, string | undefined>) {
  const event = object(value);
  const repo = object(event["repository"]);
  const pr = object(event["pull_request"]);
  const head = object(pr["head"]);
  const base = object(pr["base"]);
  const id = number(repo["id"]);
  const name = repository(repo["full_name"]);
  if (
    env["GITHUB_EVENT_NAME"] !== "pull_request" ||
    env["GITHUB_REPOSITORY"] !== name ||
    env["GITHUB_REPOSITORY_ID"] !== String(id) ||
    number(object(head["repo"])["id"]) !== id ||
    number(object(base["repo"])["id"]) !== id ||
    base["ref"] !== "main"
  ) {
    throw new Error("proof requires a same-repository PR into main");
  }
  const prNumber = number(pr["number"]);
  if (env["GITHUB_REF"] !== `refs/pull/${prNumber}/merge`) throw new Error("proof requires the synthetic merge ref");
  return { repository: name, repositoryId: id, pr: prNumber, head: sha(head["sha"]), base: sha(base["sha"]) };
}

export async function capture(env: Record<string, string | undefined>) {
  const event = capturedEvent(JSON.parse(await readFile(text(env["GITHUB_EVENT_PATH"]), "utf8")), env);
  const pkg = object(JSON.parse(await readFile("package.json", "utf8")));
  const adapters = object(JSON.parse(await readFile("packages/adapters/package.json", "utf8")));
  const result = identity({
    version: 1,
    ...event,
    runId: Number(env["GITHUB_RUN_ID"]),
    attempt: Number(env["GITHUB_RUN_ATTEMPT"]),
    commit: await git(["rev-parse", "HEAD"]),
    tree: await git(["rev-parse", "HEAD^{tree}"]),
    parents: (await git(["show", "-s", "--format=%P", "HEAD"])).split(" "),
    workflowHash: createHash("sha256")
      .update(await readFile(CI_WORKFLOW))
      .digest("hex"),
    lockHash: createHash("sha256")
      .update(await readFile("bun.lock"))
      .digest("hex"),
    cargoLockHash: createHash("sha256")
      .update(await readFile("packages/desktop/src-tauri/Cargo.lock"))
      .digest("hex"),
    packageManager: text(pkg["packageManager"]),
    bun: Bun.version,
    runtime: text(object(adapters["dependencies"])["@opencode/client"]),
    mac: labels(JSON.parse(env["ARISE_MAC_RUNNER"] || '["self-hosted","macOS","ARM64","arise"]')),
    linux: env["LINUX_CI"] === "true",
  });
  if (result.commit !== sha(env["GITHUB_SHA"])) throw new Error("actual checkout differs from platform merge SHA");
  await writeFile("proof.json", `${JSON.stringify(result)}\n`);
  await appendFile(text(env["GITHUB_OUTPUT"]), `tested_sha=${result.commit}\n`);
  return result;
}

if (import.meta.main) await capture(Bun.env);
