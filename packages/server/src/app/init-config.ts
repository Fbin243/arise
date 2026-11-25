import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONCEPTS } from "@arise/core";
import { stringify } from "yaml";
import type { QuestService } from "./quest-service.js";
import { assertWritable } from "./registry-store.js";
import { schemaDocuments, schemaModeline } from "./schema-files.js";

export interface InitResult {
  dir: string;
  created: string[];
  schemas: number;
}

const SKIP: ReadonlySet<string> = new Set(["config"]);
const FOLDERS = CONCEPTS.filter((concept) => !SKIP.has(concept));

export function starterRoutes(engine: QuestService): unknown[] {
  const ids = [...engine.config.base.pipeline.registries.pipelines.values()]
    .filter((entry) => entry.enabled)
    .map((entry) => entry.id)
    .sort();
  const targets = ids.filter((id) => id !== "router");
  const router = ids.includes("router") && targets.length > 0;
  return [
    ...(router ? [{ id: "router", pipeline: "router", with: { pipelines: targets, mode: "{{ event.mode }}" } }] : []),
    { else: "reject" },
  ];
}

export function initConfig(engine: QuestService, dir: string, model?: string): InitResult {
  assertWritable(dir);
  const created: string[] = [];
  mkdirSync(dir, { recursive: true });
  for (const folder of [...FOLDERS, "scripts"]) {
    const path = join(dir, folder);
    if (existsSync(path)) continue;
    mkdirSync(path, { recursive: true });
    created.push(path);
  }
  const config = join(dir, "config.yaml");
  if (!existsSync(config)) {
    writeFileSync(
      config,
      `${schemaModeline("config")}\n${stringify({ configVersion: 1, ...(model === undefined ? {} : { model }), routes: starterRoutes(engine) })}`,
    );
    created.push(config);
  }
  const schemaDir = join(dir, "schemas");
  mkdirSync(schemaDir, { recursive: true });
  const documents = schemaDocuments(engine);
  for (const [concept, schema] of Object.entries(documents))
    writeFileSync(join(schemaDir, `${concept}.schema.json`), `${JSON.stringify(schema, null, 2)}\n`);
  return { dir, created, schemas: Object.keys(documents).length };
}
