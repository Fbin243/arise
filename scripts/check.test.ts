import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("the check command preserves the end of a large failure report on piped stdout", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "arise-check-"));
  try {
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { lint: "exit 1", "test:coverage": "bun failure.ts" } }));
    writeFileSync(
      join(cwd, "failure.ts"),
      'process.stdout.write("passing test\\n".repeat(200_000)); process.stderr.write("final test failure\\n"); process.exitCode = 1;',
    );

    const check = fileURLToPath(new URL("./check.ts", import.meta.url));
    const proc = Bun.spawn([process.execPath, check], { cwd, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ code, signal: proc.signalCode, stderr }).toMatchObject({ code: 1, signal: null });
    expect(stdout.includes("final test failure\n")).toBe(true);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 65_000);
