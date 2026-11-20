import type { Database } from "bun:sqlite";

export type Migration = string | { sql: string; foreignKeys: false } | { run: (db: Database) => void };
