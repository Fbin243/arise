import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const workflow = Bun.YAML.parse(readFileSync(new URL("../.github/workflows/startup-validation.yml", import.meta.url), "utf8"));

test("hosted validation is read-only and requires five first attempts of each actual artifact", () => {
  expect(workflow).toMatchObject({
    permissions: { contents: "read" },
    jobs: {
      artifact: {
        strategy: {
          matrix: {
            artifact: ["linux-cli", "linux-appimage", "intel-dmg"],
            sample: [1, 2, 3, 4, 5],
            include: [
              { artifact: "linux-cli", os: "ubuntu-latest", target: "linux-x64" },
              { artifact: "linux-appimage", os: "ubuntu-22.04", bundles: "appimage,deb" },
              { artifact: "intel-dmg", os: "macos-15-intel", bundles: "dmg" },
            ],
          },
        },
        steps: expect.arrayContaining([{ name: "require a first attempt", shell: "bash", run: 'test "$GITHUB_RUN_ATTEMPT" = 1' }]),
      },
      "linux-profile": { strategy: { matrix: { trace: [true, false], "daemon-first": [true, false] } } },
    },
  });
});

test("Intel verification refuses ambiguous DMG output instead of selecting one package", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-dmg-validation-"));
  try {
    const triple = "x86_64-apple-darwin";
    const bundle = join(dir, "packages", "desktop", "src-tauri", "target", triple, "release", "bundle", "dmg");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(join(bundle, "Arise.dmg"), "");
    writeFileSync(join(bundle, "extra.dmg"), "");
    const script = fileURLToPath(new URL("./startup-validation.sh", import.meta.url));
    const child = Bun.spawnSync(["bash", script, "intel-dmg", triple], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    expect(child.exitCode).toBe(1);
    expect(child.stderr.toString()).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
