import { type SchemaSources, configJsonSchemas, manifestSchemas } from "@arise/core";
import { ActionRegistry, DEFAULTS_DIR, standardLayers } from "@arise/core";
import type { Engine } from "./engine.js";

export function schemaSourcesOf(engine: Engine): SchemaSources {
  const layers = standardLayers(engine.home, null, DEFAULTS_DIR, engine.baseSet.layers());
  const actions = new ActionRegistry(engine.baseSet, layers).all();
  return { actions, manifests: manifestSchemas(layers) };
}

export function schemaDocuments(engine: Engine): Record<string, unknown> {
  return configJsonSchemas(schemaSourcesOf(engine));
}

export function schemaModeline(concept: string): string {
  const target = concept === "config" ? `./schemas/${concept}.schema.json` : `../schemas/${concept}.schema.json`;
  return `# yaml-language-server: $schema=${target}`;
}
