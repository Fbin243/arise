import { Database } from "bun:sqlite";
import { type Compilable, DummyDriver, Kysely, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler } from "kysely";
import { migrate } from "./migrate.js";
import type { Schema } from "./schema.js";

type Bound = string | number | bigint | null | Uint8Array;

function bound(value: unknown): Bound {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Uint8Array) return value;
  throw new Error("unsupported SQL parameter");
}

function builder(): Kysely<Schema> {
  return new Kysely<Schema>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });
}

export class Db {
  readonly qb: Kysely<Schema> = builder();

  constructor(readonly raw: Database) {}

  all<O>(query: Compilable<O>): O[] {
    const compiled = query.compile();
    return this.raw.prepare<O, Bound[]>(compiled.sql).all(...compiled.parameters.map(bound));
  }

  get<O>(query: Compilable<O>): O | undefined {
    const compiled = query.compile();
    return this.raw.prepare<O, Bound[]>(compiled.sql).get(...compiled.parameters.map(bound)) ?? undefined;
  }

  run(query: Compilable): number {
    const compiled = query.compile();
    return this.raw.prepare<unknown, Bound[]>(compiled.sql).run(...compiled.parameters.map(bound)).changes;
  }

  quickCheck(): string | undefined {
    const row = this.raw.query<{ quick_check?: string }, []>("PRAGMA quick_check").get();
    return row?.quick_check;
  }

  close(): void {
    this.raw.close();
  }
}

export function openDb(file: string, onBackup?: (path: string) => void): Db {
  const raw = new Database(file, { strict: true });
  try {
    raw.run("PRAGMA foreign_keys = ON");
    migrate(raw, onBackup);
    raw.run("PRAGMA journal_mode = WAL");
    return new Db(raw);
  } catch (error) {
    raw.close();
    throw error;
  }
}
