import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";

const root = resolve(import.meta.dir, "..");

async function smokeWithFixture(source: string) {
  const dir = mkdtempSync(join(tmpdir(), "arise-smoke-version-"));
  try {
    const binary = join(dir, "arise");
    writeFileSync(binary, `#!/bin/sh\n${source}\n`, { mode: 0o700 });
    const child = Bun.spawn([process.execPath, "scripts/binary-smoke.ts", "--no-build", `--binary=${binary}`], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 40_000,
    });
    const [exitCode, stdout, stderr] = await Promise.all([child.exited, child.stdout.text(), child.stderr.text()]);
    return { exitCode, stdout, stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("binary smoke accepts a valid version after the old cold-launch deadline", async () => {
  const line = `arise ${version} (api 1, config 1)`;
  const result = await smokeWithFixture(`
if [ "$1" != version ]; then exit 42; fi
/bin/sleep 11
printf '%s\\n' '${line}'
`);
  expect(result.stdout).toContain(line);
}, 45_000);

test("binary smoke reports unexpected version output and still rejects it", async () => {
  const result = await smokeWithFixture("printf '%s\\n' 'arise wrong-version'");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toContain("arise version failed");
  expect(result.stderr).toContain("stdout: arise wrong-version");
});
