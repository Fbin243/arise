import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtinModules } from "../packages/builtins/src/index.ts";
import { CONCEPTS, CORE_ACTIONS, configJsonSchemas, schemaViolations } from "../packages/core/src/index.ts";

const root = new URL("..", import.meta.url).pathname;
const dir = join(root, "schemas");
const check = process.argv.includes("--check");

function render(): Map<string, string> {
  const modules = builtinModules(() => {
    throw new Error("schema generation never talks to GitHub");
  });
  const actions = [...CORE_ACTIONS, ...modules.flatMap((m) => m.def.actions ?? [])];
  const schemas = configJsonSchemas({ actions });
  const out = new Map<string, string>();
  for (const concept of CONCEPTS.filter((c) => c !== "notifiers")) {
    const schema = schemas[concept];
    if (schema === undefined) throw new Error(`no schema for ${concept}`);
    const violations = schemaViolations(concept, schema);
    if (violations.length > 0)
      throw new Error(`${concept} schema breaks the config rules:\n${violations.map((v) => `  ${v.path}: ${v.message}`).join("\n")}`);
    out.set(`${concept}.schema.json`, `${JSON.stringify(schema, null, 2)}\n`);
  }
  return out;
}

function sameJson(a: string, b: string): boolean {
  return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
}

const files = render();
if (check) {
  const stale = [...files]
    .filter(([name, text]) => !existsSync(join(dir, name)) || !sameJson(readFileSync(join(dir, name), "utf8"), text))
    .map(([name]) => name);
  if (stale.length > 0) {
    console.error(`schemas out of date: ${stale.join(", ")}\nrun: bun run config:schema`);
    process.exit(1);
  }
  console.log(`config schemas up to date (${files.size} files)`);
} else {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of files) writeFileSync(join(dir, name), text);
  spawnSync("bunx", ["biome", "format", "--write", dir], { cwd: root, stdio: "inherit" });
  console.log(`wrote ${files.size} schemas to schemas/`);
}
