import { type SchemaSources, configJsonSchemas, manifestSchemas } from "@arise/core";
import { DEFAULTS_DIR, standardLayers } from "@arise/core";
import type { QuestService } from "./quest-service.js";

export function schemaSourcesOf(engine: QuestService): SchemaSources {
  const layers = standardLayers(engine.home, null, DEFAULTS_DIR, engine.config.baseSet.layers());
  const packLayers = engine.config.basePacks
    .filter((pack) => pack.enabled)
    .map((pack) => ({ dir: pack.dir, source: pack.tier, version: 2 as const }));
  return { actions: engine.config.baseActions.all(), manifests: manifestSchemas([...layers, ...packLayers]) };
}

export function schemaDocuments(engine: QuestService): Record<string, unknown> {
  return configJsonSchemas(schemaSourcesOf(engine));
}

export function schemaModeline(concept: string): string {
  const target = concept === "config" ? `./schemas/${concept}.schema.json` : `../schemas/${concept}.schema.json`;
  return `# yaml-language-server: $schema=${target}`;
}
