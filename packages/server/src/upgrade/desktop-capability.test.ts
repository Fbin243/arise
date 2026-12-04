import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopCapability } from "./desktop-capability.js";

test("desktop apply requires a private live owning shell and the exact owned app sidecar", () => {
  const home = mkdtempSync(join(tmpdir(), "desktop-capability-"));
  try {
    const app = join(home, "Arise.app");
    mkdirSync(join(app, "Contents/MacOS"), { recursive: true });
    mkdirSync(join(home, "state"));
    const execPath = join(app, "Contents/MacOS/arise");
    writeFileSync(execPath, "sidecar");
    writeFileSync(join(app, "Contents/MacOS/arise-desktop"), "shell");
    const path = join(home, "state/desktop-updater.json");
    const marker = { protocol: 1, shellPid: process.pid, shellVersion: "1.2.0", app, install: true };
    writeFileSync(path, JSON.stringify(marker), { mode: 0o600 });
    const probe = { platform: "darwin", parentPid: process.pid, execPath, uid: process.getuid?.() };
    expect(desktopCapability(probe, home)).toBe(probe.uid !== 0 && probe.uid !== undefined);
    for (const invalid of [
      { platform: "linux" },
      { uid: 0 },
      { uid: undefined },
      { parentPid: process.pid + 1 },
      { execPath: join(app, "Contents/MacOS/arise-desktop") },
    ])
      expect(desktopCapability({ ...probe, ...invalid }, home)).toBe(false);
    chmodSync(path, 0o644);
    expect(desktopCapability(probe, home)).toBe(false);
    rmSync(path);
    const other = join(home, "other");
    writeFileSync(other, JSON.stringify(marker), { mode: 0o600 });
    symlinkSync(other, path);
    expect(desktopCapability(probe, home)).toBe(false);
    rmSync(path);
    writeFileSync(path, JSON.stringify({ ...marker, install: false }), { mode: 0o600 });
    expect(desktopCapability(probe, home)).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
