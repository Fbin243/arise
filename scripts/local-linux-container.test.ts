import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { packageCli } from "./local-linux-container";
import { runtimeVersion } from "./runtime-release";

test("local Linux release archives include the same pinned runtime metadata and installer as CI", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-linux-package-"));
  try {
    for (const directory of ["dist", "scripts", "output"]) mkdirSync(join(root, directory));
    copyFileSync(join(import.meta.dir, "perf-budget.json"), join(root, "scripts/perf-budget.json"));
    for (const file of ["LICENSE", "NOTICE", "README.md"]) writeFileSync(join(root, file), file);
    for (const target of ["linux-x64", "linux-arm64"]) writeFileSync(join(root, `dist/arise-${target}`), "fake binary");
    packageCli(root, "1.2.3", join(root, "output"));
    for (const target of ["linux-x64", "linux-arm64"]) {
      const stem = `arise-1.2.3-${target}`;
      const archive = join(root, "output", `${stem}.tar.gz`);
      const version = Bun.spawnSync(["tar", "-xzOf", archive, `${stem}/opencode-version`]);
      expect(version.exitCode).toBe(0);
      expect(version.stdout.toString()).toBe(`${runtimeVersion()}\n`);
      expect(Bun.spawnSync(["tar", "-tzf", archive]).stdout.toString()).toContain(`${stem}/install-runtime.sh`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
