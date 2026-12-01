import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export function digest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function walFrames(file: string) {
  const bytes = readFileSync(file);
  const pageSize = bytes.readUInt32BE(8);
  if (![0x377f0682, 0x377f0683].includes(bytes.readUInt32BE(0)) || pageSize < 512) throw new Error("invalid fixture WAL header");
  const available = Math.floor((bytes.length - 32) / (pageSize + 24));
  let frames = 0;
  let lastBoundary = 0;
  for (let frame = 0; frame < available; frame++) {
    const offset = 32 + frame * (pageSize + 24);
    if (bytes.readUInt32BE(offset + 8) !== bytes.readUInt32BE(16) || bytes.readUInt32BE(offset + 12) !== bytes.readUInt32BE(20)) break;
    frames = frame + 1;
    if (bytes.readUInt32BE(offset + 4) !== 0) lastBoundary = frames;
  }
  return { bytes: bytes.length, pageSize, frames, lastBoundary, pendingFrames: frames - lastBoundary };
}

export function checkpoint(home: string): void {
  const raw = new Database(join(home, "arise.db"));
  try {
    raw.run("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    raw.close();
  }
}

export function copyDatabase(home: string, target: string, wal = true): string {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const file = join(target, "arise.db");
  copyFileSync(join(home, "arise.db"), file);
  if (wal && existsSync(join(home, "arise.db-wal"))) copyFileSync(join(home, "arise.db-wal"), `${file}-wal`);
  return file;
}

export function databaseState(file: string, quest?: string) {
  const scratch = mkdtempSync(join(dirname(file), "observer-"));
  const raw = new Database(copyDatabase(dirname(file), scratch));
  try {
    const history = raw
      .query<{ idx: number }, []>("SELECT idx FROM _migrations ORDER BY idx")
      .all()
      .map((row) => row.idx);
    const table = raw.query("SELECT name FROM sqlite_master WHERE name = 'fixture_schema_boundary'").get();
    const boundary = table === null ? [] : raw.query<{ id: string }, []>("SELECT id FROM fixture_schema_boundary ORDER BY id").all();
    const accepted = quest === undefined ? null : raw.query("SELECT id FROM quests WHERE id = ?").get(quest);
    const integrity = raw.query("PRAGMA integrity_check").get();
    return { history, boundary, accepted, integrity };
  } finally {
    raw.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}
