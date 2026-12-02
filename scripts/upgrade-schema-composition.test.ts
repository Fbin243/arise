import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeSchemaCandidate } from "./upgrade-schema-composition.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(migrations: string): string {
  const root = mkdtempSync(join(tmpdir(), "arise-schema-composition-"));
  roots.push(root);
  mkdirSync(join(root, "packages/core/src/store/migrations"), { recursive: true });
  writeFileSync(join(root, "packages/core/src/store/db.ts"), 'process.kill(process.pid, "SIGKILL");');
  writeFileSync(join(root, "packages/core/src/migrations.ts"), migrations);
  return root;
}

test("schema candidates append fault migrations after any current migration tail", () => {
  for (const tail of ["OUTPUT_SNAPSHOTS_SQL", "OUTPUT_FILES_SQL", "FUTURE_SQL"]) {
    const original = `export const MIGRATIONS = [\n  ${tail},\n];\n`;
    const root = fixture(original);
    composeSchemaCandidate(root, root);
    const result = readFileSync(join(root, "packages/core/src/migrations.ts"), "utf8");
    expect(result).toContain(`export const MIGRATIONS = [\n  ${tail},\n  { run: fixturePrefix },\n  { run: fixturePending },\n];`);
    expect(readFileSync(join(root, "packages/core/src/store/db.ts"), "utf8")).toBe("this.raw.close();");
    expect(readFileSync(join(root, "packages/core/src/store/migrations/fixture-boundary.ts"), "utf8")).toContain("fixture_schema_boundary");
  }
});

test("schema candidates reject an unexpected migration array boundary", () => {
  const root = fixture("export const MIGRATIONS = [];\n");
  expect(() => composeSchemaCandidate(root, root)).toThrow("schema fixture migration tail changed");
});
