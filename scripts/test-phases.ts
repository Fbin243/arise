import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";

const serialFiles = [
  "packages/server/src/http/routes-packs.test.ts",
  "packages/server/src/upgrade/failure-order.test.ts",
  "packages/server/src/upgrade/native-recovery-competition.test.ts",
  "packages/server/src/upgrade/native-worker.test.ts",
  "scripts/signed-product.test.ts",
  "scripts/upgrade-schema.test.ts",
  "tests/agent-installer.test.ts",
  "tests/agent-onboarding-boundaries.test.ts",
];

const ignored = ["node_modules", "/target/", "/dist/", "/coverage/"];

async function discover(): Promise<string[]> {
  const found: string[] = [];
  for await (const file of new Glob("**/*.test.ts").scan({ cwd: process.cwd(), onlyFiles: true })) {
    if (!ignored.some((part) => `/${file}`.includes(part))) found.push(file);
  }
  return found.sort();
}

function run(args: string[]): number {
  const result = Bun.spawnSync([process.execPath, "test", ...args], { stdio: ["inherit", "inherit", "inherit"] });
  return result.exitCode;
}

const extra = process.argv.slice(2);
const coverage = extra.includes("--coverage");
const serial = new Set(serialFiles);
const parallelFiles = (await discover()).filter((file) => !serial.has(file));
const base = ["--timeout", "60000", ...extra];
const dir = (name: string): string[] => (coverage ? ["--coverage-dir", join("coverage", name)] : []);
if (coverage) rmSync("coverage", { recursive: true, force: true });
const parallelCode = run(["--parallel", ...base, ...dir("parallel"), ...parallelFiles.map((file) => `./${file}`)]);
const serialCode = run([...base, ...dir("serial"), ...serialFiles.map((file) => `./${file}`)]);
if (coverage) {
  mkdirSync("coverage", { recursive: true });
  const merged = ["parallel", "serial"].map((name) => readFileSync(join("coverage", name, "lcov.info"), "utf8"));
  writeFileSync(join("coverage", "lcov.info"), merged.join("\n"));
}
process.exit(parallelCode === 0 && serialCode === 0 ? 0 : 1);
