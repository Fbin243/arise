import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BENCHMARK = "packages/core/src/jobs/bench.test.ts";

function fixture(cwd: string, file: string): void {
  const path = join(cwd, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(join(dirname(path), "fixture.ts"), "export function value() { return true; }\n");
  writeFileSync(
    path,
    'import { expect, test } from "bun:test"; import { value } from "./fixture"; test("fixture", () => expect(value()).toBe(true));\n',
  );
}

test("the benchmark runs exactly once outside the parallel phase and contributes coverage", () => {
  const cwd = mkdtempSync(join(tmpdir(), "arise-test-phases-"));
  try {
    fixture(cwd, BENCHMARK);
    fixture(cwd, "packages/server/src/app/quest-crash.test.ts");
    fixture(cwd, "regular.test.ts");
    const script = fileURLToPath(new URL("./test-phases.ts", import.meta.url));
    const result = Bun.spawnSync([process.execPath, script, "--ci", "--coverage", "--coverage-reporter=lcov"], { cwd });
    expect({ code: result.exitCode, stderr: result.stderr.toString() }).toMatchObject({ code: 0 });
    const report = (phase: string) => readFileSync(join(cwd, "coverage", phase, "lcov.info"), "utf8");
    const source = "packages/core/src/jobs/fixture.ts";
    expect(report("benchmark")).toContain(source);
    expect(report("subprocess")).not.toContain(source);
    expect(report("parallel")).not.toContain(source);
    expect(report("")).toContain(source);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
