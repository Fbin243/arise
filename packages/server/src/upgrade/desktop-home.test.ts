import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireHomeLock } from "../boot/home-lock.js";
import { desktopHome } from "./desktop-home.js";
import { restoreSnapshot } from "./backup.js";

test("desktop backup and recovery refuse a live home owner independently of its port", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-home-")));
  const home = join(root, "home");
  const work = join(root, "work");
  const nonce = "a".repeat(64);
  mkdirSync(home);
  mkdirSync(work, { mode: 0o700 });
  const file = join(work, "plan.json");
  writeFileSync(file, JSON.stringify({ home, work, nonce, operation: `desktop-${nonce}` }), { mode: 0o600 });
  mkdirSync(join(home, "state"));
  writeFileSync(join(home, "state", "quest"), "awaiting approval");
  const otherPort = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("live owner") });
  try {
    expect(await fetch(`http://127.0.0.1:${String(otherPort.port)}`).then((response) => response.text())).toBe("live owner");
    const owner = acquireHomeLock(home, process.pid);
    expect(owner.ok).toBe(true);
    if (!owner.ok) throw new Error("fixture lock refused");
    try {
      expect(() => desktopHome(file, "backup")).toThrow("exclusive home ownership");
      expect(existsSync(join(home, "backups/upgrades", nonce))).toBe(false);
    } finally {
      owner.release();
    }
    desktopHome(file, "backup");
    writeFileSync(join(home, "state", "quest"), "candidate mutation");
    const recoveryOwner = acquireHomeLock(home, process.pid);
    expect(recoveryOwner.ok).toBe(true);
    if (!recoveryOwner.ok) throw new Error("fixture recovery lock refused");
    try {
      expect(() => desktopHome(file, "restore")).toThrow("exclusive home ownership");
      expect(readFileSync(join(home, "state", "quest"), "utf8")).toBe("candidate mutation");
    } finally {
      recoveryOwner.release();
    }
    desktopHome(file, "restore", (target, dir, failed) => {
      expect(acquireHomeLock(home, process.pid).ok).toBe(false);
      restoreSnapshot(target, dir, failed);
      expect(acquireHomeLock(home, process.pid).ok).toBe(false);
    });
    expect(readFileSync(join(home, "state", "quest"), "utf8")).toBe("awaiting approval");
    writeFileSync(join(home, "state/home.lock"), "{uncertain owner");
    expect(() => desktopHome(file, "restore")).toThrow("exclusive home ownership");
    expect(readFileSync(join(home, "state", "quest"), "utf8")).toBe("awaiting approval");
    chmodSync(file, 0o644);
    expect(() => desktopHome(file, "backup")).toThrow("private and owned");
  } finally {
    await otherPort.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});
