import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtinModules } from "../packages/builtins/src/index.ts";
import { CONCEPTS, CORE_ACTIONS, configJsonSchemas, schemaViolations } from "../packages/core/src/index.ts";
import { ownerPolicyJsonSchema } from "../packages/cli/src/owner-policy.ts";

const root = new URL("..", import.meta.url).pathname;
const dir = join(root, "schemas");
const check = process.argv.includes("--check");

const PACKS_SCHEMA = {
  type: "object",
  description: "Per pack settings, keyed by pack id (owner/name). config is validated by the schema in the pack's arise-pack.yaml.",
  propertyNames: { pattern: "^[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*$" },
  additionalProperties: {
    type: "object",
    additionalProperties: false,
    properties: {
      enabled: { type: "boolean", default: true },
      config: { type: "object" },
    },
  },
};

function withPacks(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null || !("properties" in schema)) return schema;
  const properties = schema.properties;
  if (typeof properties !== "object" || properties === null) return schema;
  return { ...schema, properties: { ...properties, packs: PACKS_SCHEMA } };
}

function render(): Map<string, string> {
  const modules = builtinModules(() => {
    throw new Error("schema generation never talks to GitHub");
  });
  const actions = [...CORE_ACTIONS, ...modules.flatMap((m) => m.def.actions ?? [])];
  const schemas = configJsonSchemas({ actions });
  const out = new Map<string, string>();
  out.set("cli-policy.schema.json", `${JSON.stringify(ownerPolicyJsonSchema(), null, 2)}\n`);
  for (const concept of CONCEPTS) {
    const schema = schemas[concept];
    if (schema === undefined) throw new Error(`no schema for ${concept}`);
    const violations = schemaViolations(concept, schema);
    if (violations.length > 0)
      throw new Error(`${concept} schema breaks the config rules:\n${violations.map((v) => `  ${v.path}: ${v.message}`).join("\n")}`);
    const final = concept === "config" ? withPacks(schema) : schema;
    out.set(`${concept}.schema.json`, `${JSON.stringify(final, null, 2)}\n`);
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
