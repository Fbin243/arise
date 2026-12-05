import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("the check command preserves the end of a large failure report on piped stdout", () => {
  const cwd = mkdtempSync(join(tmpdir(), "arise-check-"));
  try {
    mkdirSync(join(cwd, "scripts"));
    writeFileSync(join(cwd, "scripts/config-schema.ts"), "");
    const staticSteps = ["lint", "format:check", "typecheck", "knip", "sdk:api", "desktop:version"];
    const scripts = Object.fromEntries(staticSteps.map((step) => [step, "true"]));
    scripts["test:coverage"] = "bun failure.ts";
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts }));
    writeFileSync(
      join(cwd, "failure.ts"),
      'process.stdout.write("passing test\\n".repeat(200_000)); process.stderr.write("final test failure\\n"); process.exitCode = 1;',
    );

    const check = fileURLToPath(new URL("./check.ts", import.meta.url));
    const result = Bun.spawnSync([process.execPath, check], { cwd, timeout: 15_000 });
    expect(result.exitCode).toBe(1);
    expect(result.stdout.includes("final test failure\n")).toBe(true);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 20_000);
