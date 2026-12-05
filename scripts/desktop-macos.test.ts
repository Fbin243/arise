import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageMacDesktop } from "./desktop-macos.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const temporary = mkdtempSync(join(tmpdir(), "arise-macos-packaging-"));
  roots.push(temporary);
  return { temporary, bundle: join(temporary, "bundle"), version: "1.2.0-rc.1" };
}

test("seals sidecar, executable and app before creating either distribution artifact", () => {
  const options = fixture();
  const commands: string[][] = [];
  packageMacDesktop(options, (args) => {
    commands.push(args);
    const [command, , destination] = args;
    if (command === "ditto" && destination !== undefined) {
      mkdirSync(destination);
      symlinkSync("missing", join(destination, "link"));
    }
    return 0;
  });
  const app = join(options.bundle, "macos/Arise.app");
  expect(commands.slice(0, 4)).toEqual([
    ["codesign", "--force", "--sign", "-", join(app, "Contents/MacOS/arise")],
    ["codesign", "--force", "--sign", "-", join(app, "Contents/MacOS/arise-desktop")],
    ["codesign", "--force", "--sign", "-", app],
    ["codesign", "--verify", "--deep", "--strict", app],
  ]);
  expect(commands[4]?.slice(0, 2)).toEqual(["ditto", app]);
  expect(commands[5]?.[0]).toBe("hdiutil");
  expect(commands[5]).toContain("-size");
  expect(commands[5]?.at(-1)).toBe(join(options.bundle, "dmg/Arise_1.2.0-rc.1_aarch64.dmg"));
  expect(commands[6]).toEqual([
    "tar",
    "--disable-copyfile",
    "-czf",
    join(options.bundle, "macos/Arise_1.2.0-rc.1_aarch64.app.tar.gz"),
    "-C",
    join(options.bundle, "macos"),
    "Arise.app",
  ]);
  expect(readdirSync(options.temporary).filter((name) => name.startsWith("arise-dmg-stage-"))).toEqual([]);
});

test.skipIf(process.platform !== "darwin")(
  "creates a disk image containing an app with a sparse executable",
  () => {
    const options = fixture();
    packageMacDesktop(options, (args) => {
      const [command, , destination] = args;
      if (command === "ditto" && destination !== undefined) {
        const bin = join(destination, "Contents/MacOS");
        mkdirSync(bin, { recursive: true });
        const sidecar = join(bin, "arise");
        writeFileSync(sidecar, "");
        truncateSync(sidecar, 128 * 1024 * 1024);
      }
      if (command === "hdiutil") {
        return Bun.spawnSync(args, { stdout: "inherit", stderr: "inherit", timeout: 90_000 }).exitCode;
      }
      return 0;
    });
    expect(existsSync(join(options.bundle, "dmg/Arise_1.2.0-rc.1_aarch64.dmg"))).toBe(true);
  },
  120_000,
);

test.each([0, 1, 2, 3, 4, 5, 6])("stops on packaging failure at command %i and cleans temporary staging", (failure) => {
  const options = fixture();
  let calls = 0;
  expect(() => packageMacDesktop(options, () => (calls++ === failure ? 1 : 0))).toThrow("packaging failed");
  expect(calls).toBe(failure + 1);
  expect(readdirSync(options.temporary).filter((name) => name.startsWith("arise-dmg-stage-"))).toEqual([]);
});

test("rejects invalid versions and unsupported command targets before invoking native tools", () => {
  const options = fixture();
  let calls = 0;
  expect(() => packageMacDesktop({ ...options, version: "../invalid" }, () => ++calls)).toThrow("version");
  expect(calls).toBe(0);
  const script = join(import.meta.dir, "desktop-macos.ts");
  expect(Bun.spawnSync(["bun", script, "x86_64-apple-darwin", "1.2.0", options.temporary]).exitCode).toBe(1);
});
