import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { excluded, inventoryHome } from "./backup-scope.js";
import { acquireRecoveryGuard } from "./recovery-lock.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-scope-"));
  dirs.push(dir);
  return realpathSync(dir);
}

test("the inventory lists included files and skips regenerable and recursive paths", () => {
  const dir = home();
  for (const sub of ["state", "state/upgrades/x", "backups/upgrades", "runtime/assets/h", "worktrees/q", "packs", "scripts"])
    mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "arise.db"), "12345");
  writeFileSync(join(dir, "config.yaml"), "abc");
  writeFileSync(join(dir, "state/daemon.pid"), "1");
  writeFileSync(join(dir, "state/upgrades/x/journal"), "skip");
  writeFileSync(join(dir, "backups/upgrades/big"), "skip");
  writeFileSync(join(dir, "runtime/assets/h/f"), "skip");
  writeFileSync(join(dir, "worktrees/q/code"), "skip");
  writeFileSync(join(dir, "packs/lock"), "z");
  symlinkSync("/etc", join(dir, "scripts/outside"));
  const inventory = inventoryHome(dir);
  expect(inventory.files.map((file) => file.rel).sort()).toEqual(["arise.db", "config.yaml", "packs/lock"]);
  expect(inventory.symlinks).toEqual([{ rel: "scripts/outside", target: "/etc" }]);
  expect(inventory.dirs.sort()).toEqual(["packs", "scripts", "state"]);
  expect(inventory.bytes).toBe(5 + 3 + 1);
  expect(inventory.truncated).toBe(false);
});

test("exclusions match whole path segments only", () => {
  expect(excluded("backups")).toBe(true);
  expect(excluded("backups/upgrades/1")).toBe(true);
  expect(excluded("backups-old", 1)).toBe(false);
  expect(excluded("cron/output")).toBe(true);
  expect(excluded("cron/output/log")).toBe(true);
  expect(excluded("cron/output-old")).toBe(false);
  expect(excluded("state/upgrades/a")).toBe(true);
  expect(excluded("state/upgrade")).toBe(false);
  for (const path of ["state/ownership", "state/ownership/record.json", "state/resources", "state/resources/record.json"]) {
    expect(excluded(path)).toBe(true);
  }
  expect(excluded("state/ownership-old")).toBe(false);
  expect(excluded("state/resources-old")).toBe(false);
  for (const path of ["state/home.lock", "state/home.lock.guard", "state/upgrade.lock", "state/upgrade.lock.gate", "state/daemon.pid"]) {
    expect(excluded(path)).toBe(true);
  }
});

test("live ownership evidence stays outside snapshots even when it changes between inventories", () => {
  const dir = home();
  for (const name of ["ownership", "resources"]) {
    mkdirSync(join(dir, "state", name), { recursive: true });
    writeFileSync(join(dir, "state", name, "first.json"), "live evidence");
  }
  writeFileSync(join(dir, "state", "included"), "application state");
  const before = inventoryHome(dir);
  writeFileSync(join(dir, "state", "ownership", "second.json"), "new execution");
  writeFileSync(join(dir, "state", "resources", "first.json"), "new resource identity");
  expect(inventoryHome(dir)).toEqual(before);
  expect(before.files.map((file) => file.rel)).toEqual(["state/included"]);
  expect(readFileSync(join(dir, "state", "resources", "first.json"), "utf8")).toBe("new resource identity");
});

test("permanent mutex databases, their sidecars and nested installation markers are excluded", () => {
  const dir = home();
  mkdirSync(join(dir, "state"));
  mkdirSync(join(dir, "bin"));
  acquireRecoveryGuard(join(dir, "bin", ".arise-upgrade.lock.gate"), "op1")();
  for (const base of ["state/home.lock.guard.sqlite", "state/upgrade.lock.gate.sqlite", "bin/.arise-upgrade.lock.gate.sqlite"]) {
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      const path = `${base}${suffix}`;
      if (path !== "bin/.arise-upgrade.lock.gate.sqlite") writeFileSync(join(dir, path), "permanent mutex", { mode: 0o600 });
      expect(excluded(path)).toBe(true);
    }
  }
  writeFileSync(join(dir, "bin/other.sqlite"), "included");
  expect(inventoryHome(dir).files).toEqual([]);
  expect(inventoryHome(dir, 1).files.map((file) => file.rel)).toEqual(["bin/other.sqlite"]);
});

test("an unrelated reserved filename refuses the inventory instead of silently omitting user data", () => {
  const dir = home();
  mkdirSync(join(dir, "packs"));
  const path = join(dir, "packs", ".arise-upgrade.lock");
  writeFileSync(path, "unrecognized user data", { mode: 0o600 });
  expect(() => inventoryHome(dir)).toThrow();
  expect(readFileSync(path, "utf8")).toBe("unrecognized user data");
});

test("only application-owned state is inventoried without traversing external runtime, browser or discovery trees", () => {
  const dir = home();
  const included = [
    ".env",
    "STOP",
    "packs.lock",
    "arise.db-wal",
    "arise.db-shm",
    "state/profile-settings.json",
    "state/webhook-secret",
    "agents/helper.md",
    "skills/helper.yaml",
    "skillfiles/helper/SKILL.md",
    "tools/tool.yaml",
    "mcps/server.yaml",
    "pipelines/flow.yaml",
    "cron/job.yaml",
    "webhooks/hook.yaml",
    "channels/local.yaml",
    "triggers/event.yaml",
    "watchers/timer.yaml",
    "actions/action.yaml",
    "events/event.yaml",
    "guardrails/check.yaml",
    "scripts/run.py",
    "packs/demo/flow.yaml",
    "quests/q/outputs/result.txt",
  ];
  const omitted = [
    "runtime/opencode/cache/.bun/file",
    "runtime/opencode/data/session.db",
    "chrome/teams-watch/Default/Cookies",
    "brainstorm/runs/run/source/file",
    "logs/daemon.log",
    "cron/output/job.log",
    "workspaces/q/file",
    "schemas/config.json",
    "evidence/run/log",
    "arise.db.bak-old",
    "unknown/custom",
  ];
  for (const rel of [...included, ...omitted]) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), rel);
  }
  symlinkSync("/missing/target", join(dir, "chrome", "unfollowed"));
  const inventory = inventoryHome(dir);
  expect(inventory.files.map((file) => file.rel).sort()).toEqual(included.sort());
  expect(inventory.symlinks).toEqual([]);
  expect(inventory.bytes).toBe(included.reduce((total, rel) => total + rel.length, 0));
  expect(omitted.every((rel) => !excluded(rel, 1))).toBe(true);
});
