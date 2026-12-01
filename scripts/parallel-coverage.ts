import { mkdir, readFile, rm } from "node:fs/promises";
import { availableParallelism, freemem } from "node:os";
import { join } from "node:path";

const workerBytes = 4 * 1024 ** 3;

export function defaultWorkers(cpus: number, memory: number): number {
  return Math.max(1, Math.min(cpus, Math.floor(memory / workerBytes)));
}

export function requestedWorkers(args: string[], fallback: number): number {
  if (args.length === 0) return fallback;
  const match = /^--workers=([1-9]\d*)$/.exec(args[0] ?? "");
  const workers = Number(match?.[1]);
  if (args.length !== 1 || !Number.isSafeInteger(workers)) throw new Error("usage: bun run test:coverage:parallel [--workers=N]");
  return workers;
}

export function coverageCommand(workers: number): string[] {
  if (!Number.isSafeInteger(workers) || workers < 1) throw new Error("workers must be a positive safe integer");
  return [
    process.execPath,
    "test",
    "--ci",
    "--no-orphans",
    `--parallel=${workers}`,
    "--coverage",
    "--coverage-reporter=lcov",
    "--coverage-dir=coverage",
  ];
}

export async function runParallelCoverage(root: string, workers: number): Promise<number> {
  const lcov = join(root, "coverage", "lcov.info");
  await mkdir(join(root, "coverage"), { recursive: true });
  await rm(lcov, { force: true });
  const child = Bun.spawn(coverageCommand(workers), { cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    child.kill("SIGTERM");
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const code = await child.exited;
    if (interrupted || code !== 0) {
      await rm(lcov, { force: true });
      return interrupted ? 130 : code;
    }
    const report = await readFile(lcov, "utf8");
    if (!report.includes("SF:") || !report.endsWith("end_of_record\n")) throw new Error("native coverage output is missing or incomplete");
    return 0;
  } catch (error) {
    await rm(lcov, { force: true });
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error("native coverage output is missing or incomplete", { cause: error });
    }
    throw error;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}

if (import.meta.main) {
  const workers = requestedWorkers(process.argv.slice(2), defaultWorkers(availableParallelism(), freemem()));
  console.log(`coverage: native isolated file workers=${workers}; CPU=${availableParallelism()}; free memory=${freemem()}`);
  process.exit(await runParallelCoverage(new URL("..", import.meta.url).pathname, workers));
}
