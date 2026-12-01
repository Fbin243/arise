import { Database } from "bun:sqlite";

export interface FileCheck {
  integrity: string;
  schemaIndex: number;
}

export function checkDatabaseFile(path: string, mode: "full" | "quick" = "full"): FileCheck {
  const raw = new Database(path, { readwrite: true });
  try {
    const rows = raw.query<Record<string, string>, []>(mode === "quick" ? "PRAGMA quick_check" : "PRAGMA integrity_check").all();
    const integrity = rows.map((row) => Object.values(row).join(" ")).join("; ");
    const tables = raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_migrations'").all();
    if (tables.length === 0) return { integrity, schemaIndex: 0 };
    const top = raw.query<{ top: number | null }, []>("SELECT MAX(idx) AS top FROM _migrations").get()?.top;
    return { integrity, schemaIndex: top === null || top === undefined ? 0 : top + 1 };
  } finally {
    raw.close();
  }
}

export function consolidateDatabaseFile(path: string): void {
  const raw = new Database(path, { readwrite: true });
  try {
    raw.run("PRAGMA wal_checkpoint(TRUNCATE)");
    raw.run("PRAGMA journal_mode = DELETE");
  } finally {
    raw.close();
  }
}
