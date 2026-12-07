import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireFileMutex, Store } from "@arise/core";
import {
  BackupError,
  createSnapshot,
  pruneSnapshots,
  readManifest,
  restoreSnapshot,
  snapshotDir,
  verifySnapshot,
  writeEvidenceNote,
} from "./backup.js";
import { acquireRecoveryGuard } from "./recovery-lock.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-backup-"));
  dirs.push(dir);
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "packs"), { recursive: true });
  mkdirSync(join(dir, "opencode"), { recursive: true });
  new Store(join(dir, "arise.db")).close();
  writeFileSync(join(dir, "config.yaml"), "configVersion: 1\n");
  writeFileSync(join(dir, ".env"), "SECRET=1\n");
  writeFileSync(join(dir, "state", "api-token"), "tok\n", { mode: 0o600 });
  writeFileSync(join(dir, "packs", "lock.json"), "{}");
  writeFileSync(join(dir, "opencode", "data.db"), "oc");
  return dir;
}

function listTree(root: string, prefix = ""): string[] {
  return readdirSync(join(root, prefix), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? listTree(root, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]))
    .sort();
}

test("snapshot, restore and pruning never open, replace or include held permanent mutex databases", () => {
  const h = realpathSync(home());
  mkdirSync(join(h, "bin"));
  const gates = [join(h, "state", "upgrade.lock.gate"), join(h, "bin", ".arise-upgrade.lock.gate")];
  const releases = gates.map((path) => acquireRecoveryGuard(path, "op1"));
  const inodes = gates.map((path) => lstatSync(`${path}.sqlite`).ino);
  try {
    const { dir, manifest } = createSnapshot(h, "op1");
    expect(manifest.files.some((entry) => entry.rel.includes(".gate"))).toBe(false);
    createSnapshot(h, "op2");
    createSnapshot(h, "op3");
    pruneSnapshots(h, 2, ["op1"]);
    writeFileSync(join(h, "config.yaml"), "candidate config");
    restoreSnapshot(h, dir, join(h, "backups", "upgrades", "op1", "failed"));
    expect(readFileSync(join(h, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
    for (const [index, gate] of gates.entries()) {
      expect(lstatSync(`${gate}.sqlite`).ino).toBe(inodes[index] ?? -1);
      const module = new URL("../../../core/src/store/file-mutex.ts", import.meta.url).pathname;
      const code = `import { acquireFileMutex } from ${JSON.stringify(module)}; try { acquireFileMutex(${JSON.stringify(`${gate}.sqlite`)})(); process.exit(0); } catch { process.exit(2); }`;
      const child = Bun.spawnSync([process.execPath, "-e", code], {
        cwd: h,
        env: { PATH: "/usr/bin:/bin", HOME: h, TMPDIR: h },
        stdout: "ignore",
        stderr: "ignore",
        timeout: 30_000,
        killSignal: "SIGKILL",
      });
      expect(child.exitCode, `Mutex contender signal: ${child.signalCode ?? "none"}`).toBe(2);
    }
  } finally {
    for (const release of releases.reverse()) release();
  }
  for (const gate of gates) acquireRecoveryGuard(gate, "op1")();
}, 75_000);

test("pruning refuses a snapshot containing a permanent mutex before deleting any of its evidence", () => {
  const h = realpathSync(home());
  for (const index of [1, 2, 3]) createSnapshot(h, `op${String(index)}`, { copy: copyFileSync, now: () => index });
  const oldest = snapshotDir(h, "op1");
  const mutex = join(oldest, "tree", "upgrade.lock.gate.sqlite");
  const release = acquireFileMutex(mutex);
  try {
    expect(() => pruneSnapshots(h, 2, [])).toThrow("cannot be pruned");
    expect(readFileSync(join(oldest, "tree", "config.yaml"), "utf8")).toBe("configVersion: 1\n");
    expect(existsSync(join(oldest, "COMPLETE"))).toBe(true);
    expect(existsSync(mutex)).toBe(true);
  } finally {
    release();
  }
});

describe("createSnapshot", () => {
  test("preexisting partial ownership is never inferred or removed", () => {
    const h = home();
    const partial = `${snapshotDir(h, "op1")}.partial`;
    mkdirSync(partial, { recursive: true });
    writeFileSync(join(partial, "marker"), "keep");
    expect(() => createSnapshot(h, "op1")).toThrow();
    expect(readFileSync(join(partial, "marker"), "utf8")).toBe("keep");
    expect(readFileSync(join(h, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
  });

  test("captures the database, config, secrets and pack data without private runtime data", () => {
    const h = home();
    const { dir, manifest } = createSnapshot(h, "op1");
    expect(dir).toBe(snapshotDir(h, "op1"));
    const rels = manifest.files.map((f) => f.rel).sort();
    expect(rels).toEqual([".env", "arise.db", "config.yaml", "packs/lock.json", "state/api-token"]);
    expect(manifest.schema).toBe(2);
    expect(verifySnapshot(dir)).toEqual([]);
    expect(readManifest(dir).excluded).toContain("backups");
    expect(existsSync(`${dir}.partial`)).toBe(false);
  });

  test("a WAL-mode database is merged into a consistent snapshot", () => {
    const h = home();
    const db = new Database(join(h, "arise.db"));
    db.run("PRAGMA journal_mode = WAL");
    db.run("CREATE TABLE marker (v TEXT)");
    db.run("INSERT INTO marker VALUES ('kept')");
    expect(existsSync(join(h, "arise.db-wal"))).toBe(true);
    const { dir } = createSnapshot(h, "op1");
    db.close();
    const copy = new Database(join(dir, "tree", "arise.db"), { readonly: true });
    expect(copy.query("SELECT v FROM marker").get()).toEqual({ v: "kept" });
    copy.close();
    expect(existsSync(join(dir, "tree", "arise.db-wal"))).toBe(false);
  });

  test("never includes backups, upgrade state or worktrees, and records external symlinks without following them", () => {
    const h = home();
    mkdirSync(join(h, "worktrees", "q"), { recursive: true });
    writeFileSync(join(h, "worktrees", "q", "f"), "x");
    mkdirSync(join(h, "state", "upgrades", "old"), { recursive: true });
    writeFileSync(join(h, "state", "upgrades", "old", "journal.jsonl"), "x");
    mkdirSync(join(h, "scripts"));
    symlinkSync("/etc", join(h, "scripts", "etc-link"));
    createSnapshot(h, "op0");
    const { dir, manifest } = createSnapshot(h, "op1");
    const tree = listTree(join(dir, "tree"));
    expect(tree.some((p) => p.startsWith("worktrees") || p.startsWith("backups") || p.includes("upgrades"))).toBe(false);
    expect(manifest.symlinks).toEqual([{ rel: "scripts/etc-link", target: "/etc" }]);
    expect(manifest.external).toEqual(["/etc"]);
  });

  test("a failed copy such as a full disk cancels the snapshot and leaves nothing behind", () => {
    const h = home();
    const deps = {
      now: () => 1,
      copy: () => {
        throw new Error("ENOSPC: no space left on device");
      },
    };
    expect(() => createSnapshot(h, "op1", deps)).toThrow(BackupError);
    expect(existsSync(snapshotDir(h, "op1"))).toBe(false);
    expect(existsSync(`${snapshotDir(h, "op1")}.partial`)).toBe(false);
  });

  test("an unreadable source file cancels the snapshot", () => {
    const h = home();
    writeFileSync(join(h, "arise.db"), "not a database");
    expect(() => createSnapshot(h, "op1")).toThrow(BackupError);
    expect(existsSync(snapshotDir(h, "op1"))).toBe(false);
  });
});

describe("restoreSnapshot", () => {
  test("malicious manifest entries are rejected before moving any live state", () => {
    const h = home();
    const { dir, manifest } = createSnapshot(h, "op1");
    const file = manifest.files[0];
    expect(file).toBeDefined();
    const variants = [
      { ...manifest, files: [{ ...file, rel: "../marker" }] },
      { ...manifest, files: [{ ...file, rel: "/absolute" }] },
      { ...manifest, dirs: [""] },
      { ...manifest, dirs: ["backups/escape"] },
      { ...manifest, dirs: ["tmp/escape"] },
      { ...manifest, symlinks: [{ rel: "../escape", target: h }] },
      { ...manifest, symlinks: [{ rel: "packs", target: h }] },
      { ...manifest, id: "other" },
    ];
    for (const variant of variants) {
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(variant));
      expect(() => restoreSnapshot(h, dir, join(dir, "failed"))).toThrow();
      expect(readFileSync(join(h, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
      expect(existsSync(join(dir, "failed"))).toBe(false);
    }
  });

  test("restore refuses a live symlink ancestor and a redirected failed-state directory", () => {
    const h = home();
    const { dir } = createSnapshot(h, "op1");
    const outside = home();
    rmSync(join(h, "packs"), { recursive: true });
    symlinkSync(outside, join(h, "packs"));
    expect(() => restoreSnapshot(h, dir, join(dir, "failed"))).toThrow("symlink");
    expect(readFileSync(join(outside, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
    rmSync(join(h, "packs"));
    symlinkSync(outside, join(dir, "failed"));
    expect(() => restoreSnapshot(h, dir, join(dir, "failed"))).toThrow("symlink");
    expect(readFileSync(join(h, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
  });

  test("restores the snapshot, keeps the failed state as evidence and removes candidate sidecars", () => {
    const h = home();
    const { dir } = createSnapshot(h, "op1");
    writeFileSync(join(h, "config.yaml"), "changed by candidate\n");
    writeFileSync(join(h, "state", "new-file"), "from candidate");
    writeFileSync(join(h, "arise.db-wal"), "stale wal");
    writeFileSync(join(h, "arise.db-shm"), "stale shm");
    const failed = join(h, "backups", "upgrades", "op1", "failed");
    restoreSnapshot(h, dir, failed);
    expect(readFileSync(join(h, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
    expect(existsSync(join(h, "state", "new-file"))).toBe(false);
    expect(existsSync(join(h, "arise.db-wal"))).toBe(false);
    expect(existsSync(join(h, "arise.db-shm"))).toBe(false);
    expect(readFileSync(join(failed, "tree", "config.yaml"), "utf8")).toBe("changed by candidate\n");
    expect(readFileSync(join(failed, "tree", "arise.db-wal"), "utf8")).toBe("stale wal");
    expect(readFileSync(join(failed, "tree", "state", "new-file"), "utf8")).toBe("from candidate");
    expect(new Store(join(h, "arise.db")).quests.all()).toEqual([]);
    expect(readFileSync(join(h, "state", "api-token"), "utf8")).toBe("tok\n");
  });

  test("refuses a snapshot that does not verify and leaves the home untouched", () => {
    const h = home();
    const { dir } = createSnapshot(h, "op1");
    writeFileSync(join(dir, "tree", "config.yaml"), "tampered");
    writeFileSync(join(h, "config.yaml"), "live\n");
    expect(() => restoreSnapshot(h, dir, join(h, "failed"))).toThrow("does not verify");
    expect(readFileSync(join(h, "config.yaml"), "utf8")).toBe("live\n");
  });

  test("an incomplete snapshot cannot be restored", () => {
    const h = home();
    const { dir } = createSnapshot(h, "op1");
    rmSync(join(dir, "COMPLETE"));
    expect(() => restoreSnapshot(h, dir, join(h, "failed"))).toThrow("completion marker");
  });

  test("reports missing files as problems", () => {
    const h = home();
    const { dir } = createSnapshot(h, "op1");
    rmSync(join(dir, "tree", "packs", "lock.json"));
    expect(verifySnapshot(dir)).toEqual(["packs/lock.json: missing"]);
  });
});

describe("pruneSnapshots", () => {
  test("keeps the newest complete snapshots plus every protected one and never touches partial ones", () => {
    const h = home();
    let clock = 0;
    for (const id of ["a", "b", "c", "d"])
      createSnapshot(h, id, { copy: (from, to) => writeFileSync(to, readFileSync(from)), now: () => (clock += 10) });
    mkdirSync(`${snapshotDir(h, "partial")}.partial`, { recursive: true });
    const removed = pruneSnapshots(h, 2, ["a"]);
    expect(removed).toEqual(["b"]);
    expect(existsSync(snapshotDir(h, "a"))).toBe(true);
    expect(existsSync(snapshotDir(h, "c"))).toBe(true);
    expect(existsSync(snapshotDir(h, "d"))).toBe(true);
    expect(existsSync(`${snapshotDir(h, "partial")}.partial`)).toBe(true);
    expect(pruneSnapshots(join(h, "nowhere"), 2, [])).toEqual([]);
  });

  test("writes an evidence note beside failed state", () => {
    const h = home();
    writeEvidenceNote(join(h, "ev"), "why");
    expect(readFileSync(join(h, "ev", "NOTE.txt"), "utf8")).toBe("why\n");
  });

  test("a newest active snapshot does not count toward the two independent retained snapshots", () => {
    const h = home();
    let clock = 0;
    for (const id of ["a", "b", "c", "active"])
      createSnapshot(h, id, { copy: (from, to) => writeFileSync(to, readFileSync(from)), now: () => (clock += 10) });
    expect(pruneSnapshots(h, 2, ["active"])).toEqual(["a"]);
    expect(existsSync(snapshotDir(h, "active"))).toBe(true);
    expect(existsSync(snapshotDir(h, "b"))).toBe(true);
    expect(existsSync(snapshotDir(h, "c"))).toBe(true);
  });
});
