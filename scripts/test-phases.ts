import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";

const nativeFiles = [
  "packages/server/src/http/routes-packs.test.ts",
  "packages/server/src/upgrade/failure-order.test.ts",
  "packages/server/src/upgrade/native-recovery-competition.test.ts",
  "packages/server/src/upgrade/native-worker.test.ts",
  "scripts/signed-product.test.ts",
  "scripts/upgrade-schema.test.ts",
  "tests/agent-installer.test.ts",
  "tests/agent-onboarding-boundaries.test.ts",
];

const subprocessFiles = [
  "packages/adapters/src/adapters.test.ts",
  "packages/adapters/src/claude-login-lifecycle.test.ts",
  "packages/adapters/src/profile-usage-host-lifecycle.test.ts",
  "packages/adapters/src/runner-lifecycle.test.ts",
  "packages/adapters/src/runtime-opencode/server-lifecycle.test.ts",
  "packages/adapters/src/runtime-opencode/server.test.ts",
  "packages/adapters/src/script-runner.test.ts",
  "packages/builtins/src/git/links.test.ts",
  "packages/builtins/src/git/repo.test.ts",
  "packages/builtins/src/git/workdir-history.test.ts",
  "packages/builtins/src/git/workdir.test.ts",
  "packages/builtins/src/managed-lifecycle.test.ts",
  "packages/cli/src/json-cli.test.ts",
  "packages/dashboard/src/StepChat.test.tsx",
  "packages/dashboard/src/pages/ConfigPage.test.tsx",
  "packages/dashboard/src/pages/NewQuest.test.tsx",
  "packages/dashboard/src/pages/QuestDetail.test.tsx",
  "packages/dashboard/src/pages/quest-detail-content.test.tsx",
  "packages/dashboard/src/pages/quest-repository.test.tsx",
  "packages/dashboard/src/pages/quest-running.test.tsx",
  "packages/server/src/app/quest-crash.test.ts",
  "packages/server/src/app/recovery.test.ts",
  "packages/server/src/app/requests.test.ts",
  "packages/server/src/boot/daemon.test.ts",
  "packages/server/src/boot/registry-reload.test.ts",
  "packages/server/src/http/integration-packs.test.ts",
  "packages/server/src/infra/process-janitor-fixture.test.ts",
  "packages/server/src/packs/resolve.test.ts",
  "packages/server/src/packs/tools.test.ts",
  "packages/server/src/upgrade/backup.test.ts",
  "packages/server/src/upgrade/native-mutex.test.ts",
  "packages/server/src/upgrade/worker-ports.test.ts",
  "scripts/check.test.ts",
  "scripts/install.test.ts",
  "scripts/local-linux-process.test.ts",
  "scripts/upgrade-worker-ordering.test.ts",
  "tests/agent-binary.test.ts",
  "tests/agent-cli-parity.test.ts",
  "tests/agent-config-input.test.ts",
  "tests/agent-nested-input.test.ts",
  "tests/agent-onboarding-source.test.ts",
  "tests/agent-registry-semantics.test.ts",
  "tests/agent-routing-semantics.test.ts",
  "tests/packs-research.test.ts",
  "tests/packs-support-triage.test.ts",
  "tests/packs-tooling.test.ts",
];

const benchmarkFiles = ["packages/core/src/jobs/bench.test.ts"];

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
const base = ["--timeout", "60000", ...extra];
if (coverage) rmSync("coverage", { recursive: true, force: true });

function runPhase(name: string, mode: string[], files: string[]): number {
  const dir = coverage ? ["--coverage-dir", join("coverage", name)] : [];
  return run([...mode, ...base, ...dir, ...files.map((file) => `./${file}`)]);
}

const separate = new Set([...nativeFiles, ...subprocessFiles, ...benchmarkFiles]);
const phases = native
  ? [{ name: "native", mode: [], files: nativeFiles }]
  : [
      { name: "benchmark", mode: ["--isolate"], files: benchmarkFiles },
      { name: "subprocess", mode: ["--isolate"], files: subprocessFiles },
      { name: "parallel", mode: ["--parallel=4"], files: (await discover()).filter((file) => !separate.has(file)) },
    ];
const codes = phases.map(({ name, mode, files }) => runPhase(name, mode, files));
if (coverage) {
  const reports = phases.map(({ name }) => readFileSync(join("coverage", name, "lcov.info"), "utf8"));
  writeFileSync(join("coverage", "lcov.info"), reports.join("\n"));
}
process.exit(codes.every((code) => code === 0) ? 0 : 1);
