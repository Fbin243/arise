import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createShellRunner } from "./shell-runner.js";

test("managed shell commands preserve environment, failures and bounded diagnostics", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-shell-"));
  try {
    const runner = createShellRunner({ env: { PATH: "/usr/bin:/bin", ARISE_HOME: home, VALUE: "expected" } });
    const success = await runner.run(home, [{ name: "success", run: 'test "$VALUE" = expected', serial: false }]);
    expect(success).toMatchObject({ ok: true, summary: "all 1 checks passed", results: [{ name: "success", ok: true, output: "" }] });
    expect(success.results?.[0]?.durationMs).toBeGreaterThanOrEqual(0);
    const failure = await runner.run(home, [
      { name: "failure", run: "printf bad >&2; exit 7", serial: true },
      { name: "not-run", run: "exit 0", serial: false },
    ]);
    expect(failure).toMatchObject({
      ok: false,
      summary: "## failure (exit 7)\nbad",
      results: [{ name: "failure", ok: false, output: "bad" }],
    });
    expect(failure.results).toHaveLength(1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("managed shell timeout cleans TERM-resistant descendants before rejecting", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-shell-"));
  try {
    const runner = createShellRunner({ timeoutMs: 50, env: { PATH: "/usr/bin:/bin", ARISE_HOME: home } });
    const started = Date.now();
    await expect(runner.run(home, [{ name: "timeout", run: "trap '' TERM; sleep 60 & wait", serial: false }])).rejects.toThrow("timed out");
    expect(Date.now() - started).toBeLessThan(5000);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 10000);
