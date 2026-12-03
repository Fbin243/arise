import { readFileSync, rmSync, writeFileSync } from "node:fs";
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

function run(testArgs: string[]): number {
  const result = Bun.spawnSync([process.execPath, "test", ...testArgs], { stdio: ["inherit", "inherit", "inherit"] });
  return result.exitCode;
}

const args = process.argv.slice(2);
const native = args.includes("--native");
const extra = args.filter((arg) => arg !== "--native");
const coverage = extra.includes("--coverage");
const serial = new Set(serialFiles);
const base = ["--timeout", "60000", ...extra];
if (coverage) rmSync("coverage", { recursive: true, force: true });
const coverageDir = (name: string): string[] => (coverage ? ["--coverage-dir", join("coverage", name)] : []);
const files = native ? serialFiles : (await discover()).filter((file) => !serial.has(file));
const mode = native ? [] : ["--parallel"];
const code = run([...mode, ...base, ...coverageDir("run"), ...files.map((file) => `./${file}`)]);
if (coverage) writeFileSync(join("coverage", "lcov.info"), readFileSync(join("coverage", "run", "lcov.info"), "utf8"));
process.exit(code === 0 ? 0 : 1);
