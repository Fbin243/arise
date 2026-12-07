import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BENCHMARK = "packages/core/src/jobs/bench.test.ts";
const SUBPROCESS_TESTS = [
  "packages/adapters/src/adapters.test.ts",
  "packages/adapters/src/runtime-opencode/server.test.ts",
  "packages/adapters/src/script-runner.test.ts",
  "packages/builtins/src/git/links.test.ts",
  "packages/builtins/src/git/repo.test.ts",
  "packages/builtins/src/git/workdir-history.test.ts",
  "packages/builtins/src/git/workdir.test.ts",
  "packages/dashboard/src/StepChat.test.tsx",
  "packages/dashboard/src/pages/QuestDetail.test.tsx",
  "packages/dashboard/src/pages/quest-detail-content.test.tsx",
  "packages/server/src/app/quest-crash.test.ts",
  "packages/server/src/app/requests.test.ts",
  "packages/server/src/boot/daemon.test.ts",
  "packages/server/src/boot/registry-reload.test.ts",
  "packages/server/src/packs/tools.test.ts",
  "packages/server/src/upgrade/worker-ports.test.ts",
  "scripts/check.test.ts",
  "scripts/install.test.ts",
  "tests/agent-cli-parity.test.ts",
  "tests/agent-registry-semantics.test.ts",
  "tests/agent-routing-semantics.test.ts",
  "tests/packs-research.test.ts",
  "tests/packs-support-triage.test.ts",
  "tests/packs-tooling.test.ts",
];

function fixture(cwd: string, file: string): string {
  const path = join(cwd, file);
  const name = `${basename(file).replace(/\.test\.tsx?$/, "")}-fixture`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(join(dirname(path), `${name}.ts`), "export function value() { return true; }\n");
  writeFileSync(
    path,
    `import { expect, test } from "bun:test"; import { value } from "./${name}"; test("fixture", () => expect(value()).toBe(true));\n`,
  );
  return join(dirname(file), `${name}.ts`);
}

test("benchmark and subprocess suites stay out of the parallel phase and contribute coverage", () => {
  const cwd = mkdtempSync(join(tmpdir(), "arise-test-phases-"));
  try {
    const benchmark = fixture(cwd, BENCHMARK);
    const subprocess = SUBPROCESS_TESTS.map((file) => fixture(cwd, file));
    const regular = fixture(cwd, "regular.test.ts");
    const script = fileURLToPath(new URL("./test-phases.ts", import.meta.url));
    const result = Bun.spawnSync([process.execPath, script, "--ci", "--coverage", "--coverage-reporter=lcov"], { cwd });
    expect({ code: result.exitCode, stderr: result.stderr.toString() }).toMatchObject({ code: 0 });
    const reports = ["benchmark", "subprocess", "parallel"].map((phase) => readFileSync(join(cwd, "coverage", phase, "lcov.info"), "utf8"));
    const combined = readFileSync(join(cwd, "coverage", "lcov.info"), "utf8");
    for (const [phase, sources] of [[benchmark], subprocess, [regular]].entries()) {
      for (const source of sources) {
        expect(
          reports.flatMap((report, index) => (report.includes(source) ? [index] : [])),
          source,
        ).toEqual([phase]);
        expect(combined).toContain(source);
      }
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);
