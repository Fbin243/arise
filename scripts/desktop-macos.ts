import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { isVersion } from "./release.ts";

type Run = (args: string[]) => number;

interface Options {
  bundle: string;
  version: string;
  temporary: string;
}

function execute(args: string[]): number {
  return Bun.spawnSync(args, { stdout: "inherit", stderr: "inherit" }).exitCode;
}

export function packageMacDesktop(options: Options, run: Run = execute): void {
  if (!isVersion(options.version)) throw new Error("invalid macOS desktop version");
  const { bundle, temporary, version } = options;
  const app = join(bundle, "macos", "Arise.app");
  const checked = (args: string[]): void => {
    if (run(args) !== 0) throw new Error(`macOS desktop packaging failed: ${args[0] ?? "command"}`);
  };
  for (const path of [join(app, "Contents/MacOS/arise"), join(app, "Contents/MacOS/arise-desktop"), app]) {
    checked(["codesign", "--force", "--sign", "-", path]);
  }
  checked(["codesign", "--verify", "--deep", "--strict", app]);
  const stage = mkdtempSync(join(temporary, "arise-dmg-stage-"));
  try {
    checked(["ditto", app, join(stage, "Arise.app")]);
    symlinkSync("/Applications", join(stage, "Applications"));
    mkdirSync(join(bundle, "dmg"), { recursive: true });
    checked([
      "hdiutil",
      "create",
      "-volname",
      "Arise",
      "-srcfolder",
      stage,
      "-format",
      "UDZO",
      join(bundle, "dmg", `Arise_${version}_aarch64.dmg`),
    ]);
    checked([
      "tar",
      "--disable-copyfile",
      "-czf",
      join(bundle, "macos", `Arise_${version}_aarch64.app.tar.gz`),
      "-C",
      join(bundle, "macos"),
      "Arise.app",
    ]);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [triple, version, temporary] = process.argv.slice(2);
  if (triple !== "aarch64-apple-darwin" || version === undefined || temporary === undefined || process.argv.length !== 5) {
    throw new Error("usage: bun scripts/desktop-macos.ts aarch64-apple-darwin <version> <temporary-directory>");
  }
  packageMacDesktop({ bundle: resolve(`packages/desktop/src-tauri/target/${triple}/release/bundle`), version, temporary });
}
