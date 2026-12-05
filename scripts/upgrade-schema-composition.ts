import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function replace(source: string, path: string, before: string, after: string): void {
  const file = join(source, path);
  const text = readFileSync(file, "utf8");
  if (text.split(before).length !== 2) throw new Error(`schema fixture boundary changed: ${path}`);
  writeFileSync(file, text.replace(before, after));
}

export function composeWalExit(source: string, root: string): void {
  replace(source, "packages/core/src/store/db.ts", "this.raw.close();", 'process.kill(process.pid, "SIGKILL");');
  replace(
    source,
    "packages/core/src/store/db.ts",
    'raw.run("PRAGMA journal_mode = WAL");',
    'raw.run("PRAGMA journal_mode = WAL");\nraw.run("PRAGMA wal_autocheckpoint = 0");',
  );
  replace(
    source,
    "packages/server/src/upgrade/backup.ts",
    "const inventory = inventoryHome(home);",
    `const fixtureProof = ${JSON.stringify(join(root, "snapshot-input"))};
mkdirSync(fixtureProof, { recursive: true });
for (const suffix of ["", "-wal"]) copyFileSync(join(home, "arise.db" + suffix), join(fixtureProof, "arise.db" + suffix));
const inventory = inventoryHome(home);`,
  );
}

export function composeSlowWorkerStart(source: string): void {
  replace(
    source,
    "packages/server/src/upgrade/worker-main.ts",
    "const plan = readPlan(planFile);",
    `const plan = readPlan(planFile);
  if (readProcessEnv()["ARISE_FIXTURE_SLOW_WORKER"] === "1") await Bun.sleep(12_000);`,
  );
}

export function composeSchemaCandidate(source: string, root: string): void {
  replace(source, "packages/core/src/store/db.ts", 'process.kill(process.pid, "SIGKILL");', "this.raw.close();");
  const file = join(source, "packages/core/src/migrations.ts");
  const text = readFileSync(file, "utf8");
  if (!text.endsWith("\n];\n")) throw new Error("schema fixture migration tail changed");
  writeFileSync(
    file,
    `import { fixturePrefix, fixturePending } from "./store/migrations/fixture-boundary.js";\n${text.slice(0, -4)}
  { run: fixturePrefix },
  { run: fixturePending },
];
`,
  );
  writeFileSync(
    join(source, "packages/core/src/store/migrations/fixture-boundary.ts"),
    `import { existsSync, readFileSync, appendFileSync } from "node:fs";
const fault = ${JSON.stringify(join(root, "migration-fault"))};
const trace = ${JSON.stringify(join(root, "migration-trace"))};
export function fixturePrefix(raw) {
  raw.run("CREATE TABLE fixture_schema_boundary (id TEXT PRIMARY KEY, value TEXT NOT NULL)");
  raw.run("INSERT INTO fixture_schema_boundary VALUES ('prefix', 'committed-prefix')");
}
export function fixturePending(raw) {
  raw.run("INSERT INTO fixture_schema_boundary VALUES ('pending', 'second-migration')");
  raw.run("PRAGMA cache_size = 1");
  raw.run("PRAGMA cache_spill = 1");
  raw.run("UPDATE fixture_schema_boundary SET value = hex(zeroblob(262144)) WHERE id = 'pending'");
  appendFileSync(trace, JSON.stringify({ event: "inside-pending", pid: process.pid }) + "\\n");
  if (!existsSync(fault)) return;
  const mode = readFileSync(fault, "utf8");
  if (mode === "death") process.kill(-process.pid, "SIGKILL");
  if (mode === "failure") throw new Error("fixture pending migration failure");
}
`,
  );
}
