import { sha } from "./ci-proof-data.js";

async function commit(root: string, reference: string): Promise<string> {
  const child = Bun.spawn(["git", "rev-parse", "--verify", reference], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(`cannot verify local target commit: ${stderr}`);
  return sha(stdout.trim());
}

export async function checkedTarget(value: unknown, env: Record<string, string | undefined>, root = process.cwd()): Promise<string> {
  const target = sha(value);
  const actual = await commit(root, "HEAD^{commit}");
  if (target !== actual) throw new Error("requested proof target differs from the actual checkout");
  if (env["GITHUB_ACTIONS"] === "true") {
    const event = await commit(root, `${sha(env["GITHUB_SHA"])}^{commit}`);
    if (event !== actual) throw new Error("platform event commit differs from the actual checkout");
  }
  return target;
}
