import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpoint, copyDatabase, databaseState, digest, walFrames } from "./schema-data-fixture.js";

test("database fixture observes independent copies without checkpointing original WAL evidence", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-schema-data-"));
  const home = join(root, "home");
  mkdirSync(home);
  const raw = new Database(join(home, "arise.db"));
  try {
    raw.run("PRAGMA journal_mode = WAL");
    raw.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
    raw.run("INSERT INTO _migrations VALUES (0)");
    raw.run("CREATE TABLE quests (id TEXT PRIMARY KEY)");
    checkpoint(home);
    raw.run("INSERT INTO quests VALUES ('accepted')");
    const main = copyDatabase(home, join(root, "main"), false);
    const paired = copyDatabase(home, join(root, "paired"));
    const before = digest(`${paired}-wal`);
    expect(databaseState(main, "accepted").accepted).toBeNull();
    expect(databaseState(paired, "accepted")).toEqual({
      history: [0],
      boundary: [],
      accepted: { id: "accepted" },
      integrity: { integrity_check: "ok" },
    });
    expect(digest(`${paired}-wal`)).toBe(before);
    raw.run("CREATE TABLE fixture_schema_boundary (id TEXT PRIMARY KEY)");
    raw.run("INSERT INTO fixture_schema_boundary VALUES ('prefix')");
    expect(databaseState(copyDatabase(home, join(root, "prefix"))).boundary).toEqual([{ id: "prefix" }]);
    expect(databaseState(main).accepted).toBeNull();
  } finally {
    raw.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("WAL fixture identifies committed frames and uncommitted tail without replaying it", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-wal-frames-"));
  try {
    const bytes = Buffer.alloc(32 + 2 * (512 + 24));
    bytes.writeUInt32BE(0x377f0682, 0);
    bytes.writeUInt32BE(512, 8);
    bytes.writeUInt32BE(1, 32 + 4);
    const file = join(root, "wal");
    writeFileSync(file, bytes);
    expect(walFrames(file)).toEqual({ bytes: bytes.length, pageSize: 512, frames: 2, lastBoundary: 1, pendingFrames: 1 });
    const stale = Buffer.concat([bytes, Buffer.alloc(512 + 24)]);
    const tail = 32 + 2 * (512 + 24);
    stale.writeUInt32BE(1, tail + 4);
    stale.writeUInt32BE(1, tail + 8);
    writeFileSync(file, stale);
    expect(walFrames(file)).toEqual({ bytes: stale.length, pageSize: 512, frames: 2, lastBoundary: 1, pendingFrames: 1 });
    bytes.writeUInt32BE(1, 32 + 512 + 24 + 4);
    writeFileSync(file, bytes);
    expect(walFrames(file).pendingFrames).toBe(0);
    bytes.writeUInt32BE(0, 0);
    writeFileSync(file, bytes);
    expect(() => walFrames(file)).toThrow("invalid fixture WAL header");
    bytes.writeUInt32BE(0x377f0683, 0);
    bytes.writeUInt32BE(0, 8);
    writeFileSync(file, bytes);
    expect(() => walFrames(file)).toThrow("invalid fixture WAL header");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
