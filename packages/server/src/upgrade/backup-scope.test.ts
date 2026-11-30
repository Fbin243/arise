import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { excluded, inventoryHome } from "./backup-scope.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-scope-"));
  dirs.push(dir);
  return dir;
}

test("the inventory lists included files and skips regenerable and recursive paths", () => {
  const dir = home();
  for (const sub of ["state", "state/upgrades/x", "backups/upgrades", "runtime/assets/h", "worktrees/q", "packs"])
    mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "arise.db"), "12345");
  writeFileSync(join(dir, "config.yaml"), "abc");
  writeFileSync(join(dir, "state/daemon.pid"), "1");
  writeFileSync(join(dir, "state/upgrades/x/journal"), "skip");
  writeFileSync(join(dir, "backups/upgrades/big"), "skip");
  writeFileSync(join(dir, "runtime/assets/h/f"), "skip");
  writeFileSync(join(dir, "worktrees/q/code"), "skip");
  writeFileSync(join(dir, "packs/lock"), "z");
  symlinkSync("/etc", join(dir, "outside"));
  const inventory = inventoryHome(dir);
  expect(inventory.files.map((file) => file.rel).sort()).toEqual(["arise.db", "config.yaml", "packs/lock", "state/daemon.pid"]);
  expect(inventory.symlinks).toEqual([{ rel: "outside", target: "/etc" }]);
  expect(inventory.dirs.sort()).toEqual(["packs", "runtime", "state"]);
  expect(inventory.bytes).toBe(5 + 3 + 1 + 1);
  expect(inventory.truncated).toBe(false);
});

test("exclusions match whole path segments only", () => {
  expect(excluded("backups")).toBe(true);
  expect(excluded("backups/upgrades/1")).toBe(true);
  expect(excluded("backups-old")).toBe(false);
  expect(excluded("state/upgrades/a")).toBe(true);
  expect(excluded("state/upgrade")).toBe(false);
});
