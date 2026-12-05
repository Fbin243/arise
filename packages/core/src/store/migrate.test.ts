import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MIGRATIONS } from "../migrations.js";
import { migrate } from "./migrate.js";
import { CATALOGS_SQL } from "./migrations/m24-catalogs.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture(): { raw: Database; file: string; directory: string } {
  const directory = mkdtempSync(join(tmpdir(), "arise-migrate-"));
  directories.push(directory);
  const file = join(directory, "arise.db");
  return { raw: new Database(file), file, directory };
}

const previousVersion = MIGRATIONS.indexOf(CATALOGS_SQL) - 1;

function previousDatabase(raw: Database): void {
  raw.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
  for (const [idx, migration] of MIGRATIONS.entries()) {
    if (migration === CATALOGS_SQL) break;
    if (typeof migration === "string") raw.run(migration);
    else if ("run" in migration) migration.run(raw);
    else raw.run(migration.sql);
    raw.query("INSERT INTO _migrations VALUES (?)").run(idx);
  }
  raw.run("CREATE TABLE messages (id TEXT PRIMARY KEY)");
}

test("applies every migration once and is idempotent", () => {
  const raw = new Database(":memory:", { strict: true });
  migrate(raw);
  migrate(raw);
  expect(raw.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length);
  expect(raw.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name = 'quest_labels'").get()).toBeDefined();
  raw.close();
});

test("initializes a pristine database in one durable transaction with foreign keys enforced afterward", () => {
  const { raw } = fixture();
  raw.run("PRAGMA foreign_keys = ON");
  const transactions = spyOn(raw, "transaction");
  try {
    migrate(raw);
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(raw.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(raw.query("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(raw.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    expect(raw.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length);
  } finally {
    transactions.mockRestore();
    raw.close();
  }
});

test("a failed pristine initialization rolls back all schema changes and restores foreign keys", () => {
  const { raw } = fixture();
  raw.run("PRAGMA foreign_keys = ON");
  const run = raw.run.bind(raw);
  let creates = 0;
  const failure = spyOn(raw, "run").mockImplementation((sql, ...bindings) => {
    if (sql.includes("CREATE TABLE") && ++creates === 3) throw new Error("injected schema failure");
    return run(sql, ...bindings);
  });
  try {
    expect(() => migrate(raw)).toThrow("injected schema failure");
    expect(raw.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()).toEqual([]);
    expect(raw.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    failure.mockRestore();
    migrate(raw);
    expect(raw.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  } finally {
    failure.mockRestore();
    raw.close();
  }
});

test("refuses a newer schema without modifying it or creating backups", () => {
  const { raw, directory } = fixture();
  migrate(raw);
  raw.query("INSERT INTO _migrations(idx) VALUES (?)").run(MIGRATIONS.length);
  expect(() => migrate(raw)).toThrow(
    `database is newer than this arise (schema ${String(MIGRATIONS.length)} > ${String(MIGRATIONS.length - 1)}); upgrade arise or restore a backup`,
  );
  expect(raw.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length + 1);
  expect(readdirSync(directory).filter((name) => name.includes(".bak-"))).toEqual([]);
  raw.close();
});

test("backs up committed WAL data and the old schema before migrating, then skips current databases", () => {
  const { raw, file, directory } = fixture();
  previousDatabase(raw);
  raw.run("PRAGMA journal_mode = WAL");
  raw.run("PRAGMA wal_autocheckpoint = 0");
  raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('r', '/r', 'retained', 1)");
  const paths: string[] = [];
  migrate(raw, (path) => paths.push(path));
  expect(paths).toHaveLength(1);
  expect(paths[0]?.startsWith(`${realpathSync(file)}.bak-${String(previousVersion)}-`)).toBe(true);
  const saved = new Database(paths[0] ?? "", { readonly: true });
  expect(saved.query<{ name: string }, []>("SELECT name FROM repos").get()?.name).toBe("retained");
  expect(saved.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
  expect(saved.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  expect(saved.query("SELECT name FROM sqlite_master WHERE name = 'messages'").get()).not.toBeNull();
  expect(saved.query("SELECT name FROM sqlite_master WHERE name = 'catalogs'").get()).toBeNull();
  saved.close();
  migrate(raw);
  expect(readdirSync(directory).filter((name) => name.includes(".bak-"))).toHaveLength(1);
  expect(raw.query("SELECT name FROM sqlite_master WHERE name = 'messages'").get()).not.toBeNull();
  expect(raw.query("SELECT name FROM sqlite_master WHERE name = 'catalogs'").get()).not.toBeNull();
  raw.close();
});

test("skips fresh files and empty existing files", () => {
  const { raw, directory } = fixture();
  const paths: string[] = [];
  migrate(raw, (path) => paths.push(path));
  expect(paths).toEqual([]);
  expect(readdirSync(directory)).toEqual(["arise.db"]);
  raw.close();
});

test("backs up non-empty databases without migration history and bounds retention to five", () => {
  const { raw, directory } = fixture();
  raw.run("CREATE TABLE retained(value TEXT)");
  for (let n = 0; n < 7; n++) {
    writeFileSync(join(directory, `arise.db.bak--1-${String(n)}-00000000-0000-0000-0000-000000000000`), "");
  }
  writeFileSync(join(directory, "arise.db.bak-not-managed"), "keep");
  migrate(raw);
  expect(readdirSync(directory).filter((name) => name.includes(".bak--1-"))).toHaveLength(5);
  expect(readdirSync(directory)).toContain("arise.db.bak-not-managed");
  raw.close();
});

test("does not apply pending migrations if a consistent backup cannot be created", () => {
  const { raw } = fixture();
  previousDatabase(raw);
  raw.run("BEGIN");
  expect(() => migrate(raw)).toThrow();
  expect(raw.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
  raw.run("ROLLBACK");
  raw.close();
});

async function compiledOpener(directory: string): Promise<string> {
  const source = join(directory, "open.ts");
  const binary = join(directory, "open");
  writeFileSync(
    source,
    [
      `import { openDb } from ${JSON.stringify(join(import.meta.dir, "db.ts"))};`,
      'const file = process.argv[2]; if (file === undefined) throw new Error("missing database");',
      "const db = openDb(file);",
      'const valid = db.quickCheck() === "ok";',
      "db.close();",
      "process.exit(valid ? 0 : 1);",
    ].join("\n"),
  );
  const child = Bun.spawn([process.execPath, "build", "--compile", source, "--outfile", binary], {
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: directory, TMPDIR: directory },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const [exit, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (exit !== 0) throw new Error(`database fixture compile failed: ${stderr}`);
  return binary;
}

function openCompiled(binary: string, file: string): { exit: number; error: string } {
  const result = Bun.spawnSync([binary, file], {
    cwd: dirname(file),
    env: { PATH: "/usr/bin:/bin", HOME: dirname(file), TMPDIR: dirname(file) },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  return { exit: result.exitCode, error: new TextDecoder().decode(result.stderr) };
}

test("compiled database startup migrates the real previous schema and backs up committed WAL data", async () => {
  const { raw, file, directory } = fixture();
  try {
    previousDatabase(raw);
    raw.run("PRAGMA journal_mode = WAL");
    raw.run("PRAGMA wal_autocheckpoint = 0");
    raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('native', '/native', 'committed-wal', 1)");
    const binary = await compiledOpener(directory);
    expect(openCompiled(binary, file).exit).toBe(0);
    expect(raw.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length - 1);
    expect(raw.query("SELECT name FROM repos WHERE id = 'native'").get()).toEqual({ name: "committed-wal" });
    const backups = readdirSync(directory).filter((name) => name.startsWith("arise.db.bak-"));
    expect(backups).toHaveLength(1);
    const saved = new Database(join(directory, backups[0] ?? ""), { readonly: true });
    try {
      expect(saved.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
      expect(saved.query("SELECT name FROM repos WHERE id = 'native'").get()).toEqual({ name: "committed-wal" });
      expect(saved.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    } finally {
      saved.close();
    }
    expect(openCompiled(binary, file).exit).toBe(0);
    expect(readdirSync(directory).filter((name) => name.startsWith("arise.db.bak-"))).toEqual(backups);
  } finally {
    raw.close();
  }
}, 60_000);

test("compiled database startup preserves the legacy schema and a usable backup on a real migration error", async () => {
  const { raw, file, directory } = fixture();
  try {
    previousDatabase(raw);
    raw.run("CREATE TABLE catalogs (fixture TEXT)");
    raw.run("INSERT INTO catalogs VALUES ('preserved-conflict')");
    const binary = await compiledOpener(directory);
    const opened = openCompiled(binary, file);
    expect(opened.exit).not.toBe(0);
    expect(opened.error).toContain("table catalogs already exists");
    expect(raw.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
    expect(raw.query("SELECT fixture FROM catalogs").get()).toEqual({ fixture: "preserved-conflict" });
    const backups = readdirSync(directory).filter((name) => name.startsWith("arise.db.bak-"));
    expect(backups).toHaveLength(1);
    const saved = new Database(join(directory, backups[0] ?? ""), { readonly: true });
    try {
      expect(saved.query("SELECT fixture FROM catalogs").get()).toEqual({ fixture: "preserved-conflict" });
      expect(saved.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    } finally {
      saved.close();
    }
  } finally {
    raw.close();
  }
}, 60_000);

test("compiled database startup refuses newer schema without backup or history mutation", async () => {
  const { raw, file, directory } = fixture();
  try {
    migrate(raw);
    raw.query("INSERT INTO _migrations(idx) VALUES (?)").run(MIGRATIONS.length);
    const binary = await compiledOpener(directory);
    const opened = openCompiled(binary, file);
    expect(opened.exit).not.toBe(0);
    expect(opened.error).toContain("database is newer than this arise");
    expect(raw.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(MIGRATIONS.length);
    expect(readdirSync(directory).filter((name) => name.startsWith("arise.db.bak-"))).toEqual([]);
    expect(raw.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  } finally {
    raw.close();
  }
}, 60_000);

test("compiled migration failure after a committed prefix retains that prefix and the original backup", async () => {
  const { raw, file, directory } = fixture();
  try {
    previousDatabase(raw);
    raw.run("ALTER TABLE step_outputs ADD COLUMN snapshot INTEGER NOT NULL DEFAULT 0");
    const binary = await compiledOpener(directory);
    const opened = openCompiled(binary, file);
    expect(opened.exit).not.toBe(0);
    expect(opened.error).toContain("duplicate column name: snapshot");
    expect(raw.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion + 1);
    expect(raw.query("SELECT name FROM sqlite_master WHERE name = 'catalogs'").get()).not.toBeNull();
    expect(raw.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    const backups = readdirSync(directory).filter((name) => name.startsWith("arise.db.bak-"));
    expect(backups).toHaveLength(1);
    const saved = new Database(join(directory, backups[0] ?? ""), { readonly: true });
    try {
      expect(saved.query<{ n: number }, []>("SELECT MAX(idx) AS n FROM _migrations").get()?.n).toBe(previousVersion);
      expect(saved.query("SELECT name FROM sqlite_master WHERE name = 'catalogs'").get()).toBeNull();
      expect(saved.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    } finally {
      saved.close();
    }
  } finally {
    raw.close();
  }
}, 60_000);
