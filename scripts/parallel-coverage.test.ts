import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { coverageCommand, defaultWorkers, requestedWorkers, runParallelCoverage } from "./parallel-coverage.js";

test("resource-based defaults are CPU and free-memory bounded without a fixed two-worker ceiling", () => {
  expect(defaultWorkers(8, 32 * 1024 ** 3)).toBe(8);
  expect(defaultWorkers(8, 9 * 1024 ** 3)).toBe(2);
  expect(defaultWorkers(2, 32 * 1024 ** 3)).toBe(2);
  expect(defaultWorkers(8, 1024)).toBe(1);
});

test("explicit workers are validated and do not change case concurrency or test discovery", () => {
  expect(requestedWorkers([], 3)).toBe(3);
  expect(requestedWorkers(["--workers=4"], 2)).toBe(4);
  for (const args of [
    ["--workers=0"],
    ["--workers=-1"],
    ["--workers=1.5"],
    ["--workers=Infinity"],
    ["--concurrent"],
    ["--workers=2", "x"],
  ]) {
    expect(() => requestedWorkers(args, 2)).toThrow("usage:");
  }
  expect(coverageCommand(3)).toEqual([
    process.execPath,
    "test",
    "--ci",
    "--no-orphans",
    "--parallel=3",
    "--coverage",
    "--coverage-reporter=lcov",
    "--coverage-dir=coverage",
  ]);
  expect(() => coverageCommand(0)).toThrow("positive safe integer");
});

test("native failure propagates and removes both stale and failed gate artifacts", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-parallel-failure-"));
  try {
    await writeFile(join(root, "bunfig.toml"), "[test]\n");
    await writeFile(join(root, "fail.test.ts"), 'import { expect, test } from "bun:test";\ntest("failure", () => expect(1).toBe(2));\n');
    expect(await runParallelCoverage(root, 2)).toBe(1);
    await expect(readFile(join(root, "coverage", "lcov.info"), "utf8")).rejects.toThrow("ENOENT");
    await writeFile(join(root, "coverage", "lcov.info"), "stale");
    await rm(join(root, "fail.test.ts"));
    expect(await runParallelCoverage(root, 2)).not.toBe(0);
    await expect(readFile(join(root, "coverage", "lcov.info"), "utf8")).rejects.toThrow("ENOENT");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15_000);

test("successful native coverage is retained and an empty source report fails closed", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-parallel-report-"));
  try {
    await writeFile(join(root, "bunfig.toml"), "[test]\n");
    await writeFile(join(root, "source.ts"), "export function value() { return 42; }\n");
    await writeFile(
      join(root, "source.test.ts"),
      'import { expect, test } from "bun:test";\nimport { value } from "./source.ts";\ntest("source", () => expect(value()).toBe(42));\n',
    );
    expect(await runParallelCoverage(root, 2)).toBe(0);
    expect(await readFile(join(root, "coverage", "lcov.info"), "utf8")).toContain("SF:source.ts");
    await writeFile(join(root, "source.test.ts"), 'import { expect, test } from "bun:test";\ntest("empty", () => expect(1).toBe(1));\n');
    await expect(runParallelCoverage(root, 2)).rejects.toThrow("native coverage output is missing or incomplete");
    await expect(readFile(join(root, "coverage", "lcov.info"), "utf8")).rejects.toThrow("ENOENT");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15_000);

async function waitForFile(path: string): Promise<string> {
  const deadline = Date.now() + 5000;
  while (!(await Bun.file(path).exists()) && Date.now() < deadline) await Bun.sleep(10);
  return readFile(path, "utf8");
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return false;
    throw error;
  }
}

test("cancellation exits nonzero, kills native workers and leaves no accepted report", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-parallel-cancel-"));
  const started = join(root, "started");
  await writeFile(join(root, "bunfig.toml"), "[test]\n");
  await writeFile(
    join(root, "wait.test.ts"),
    `import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
test("wait", async () => {
  writeFileSync(${JSON.stringify(started)}, String(process.pid));
  await Bun.sleep(60000);
  expect(true).toBe(true);
}, 65000);
`,
  );
  const module = pathToFileURL(join(import.meta.dir, "parallel-coverage.ts")).href;
  await writeFile(
    join(root, "runner.ts"),
    `import { runParallelCoverage } from ${JSON.stringify(module)};\nprocess.exit(await runParallelCoverage(${JSON.stringify(root)}, 2));\n`,
  );
  const child = Bun.spawn([process.execPath, join(root, "runner.ts")], { stdout: "ignore", stderr: "ignore", timeout: 10_000 });
  try {
    const worker = Number(await waitForFile(started));
    expect(Number.isSafeInteger(worker)).toBe(true);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(130);
    await expect(readFile(join(root, "coverage", "lcov.info"), "utf8")).rejects.toThrow("ENOENT");
    const deadline = Date.now() + 3000;
    while (alive(worker) && Date.now() < deadline) await Bun.sleep(10);
    expect(alive(worker)).toBe(false);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await child.exited;
    await rm(root, { recursive: true, force: true });
  }
}, 15_000);
