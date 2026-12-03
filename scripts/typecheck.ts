import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const jobsArg = process.argv[2];
const limit = jobsArg === undefined ? 3 : Number(jobsArg);

function workspaces(): string[] {
  const dirs = readdirSync("packages", { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join("packages", entry.name));
  return [...dirs, "tests"].filter((dir) => existsSync(join(dir, "tsconfig.json")));
}

async function check(dir: string): Promise<{ dir: string; code: number; output: string }> {
  const proc = Bun.spawn(
    [process.execPath, "x", "tsc", "-p", "tsconfig.json", "--incremental", "--tsBuildInfoFile", "node_modules/.cache/tsc.tsbuildinfo"],
    { cwd: dir, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { dir, code, output: out + err };
}

const queue = workspaces();
const failures: { dir: string; output: string }[] = [];

async function worker(): Promise<void> {
  for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
    const result = await check(dir);
    if (result.code !== 0) failures.push({ dir: result.dir, output: result.output });
  }
}

await Promise.all(Array.from({ length: Math.max(1, limit) }, worker));

for (const failure of failures) process.stderr.write(`${failure.dir}\n${failure.output}\n`);
process.exit(failures.length === 0 ? 0 : 1);
