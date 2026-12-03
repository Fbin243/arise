import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { z } from "zod";
import { jsonSchema } from "../actions/json-schema.js";
import { readEventSchema } from "./concept-file.js";
import type { Layer } from "./load.js";
import { filterRegistryArtifacts, isRegistryYaml } from "./directories.js";
import { formatProblem } from "./yaml-source.js";

export interface EventDecl {
  id: string;
  path: string;
  key: string | undefined;
  definition: Record<string, unknown>;
  schema: z.ZodType<Record<string, unknown>>;
}

export function loadEventDecls(layers: Layer[], problems?: string[]): Map<string, EventDecl> {
  const decls = new Map<string, EventDecl>();
  for (const layer of layers) {
    const root = join(layer.dir, "events");
    if (!existsSync(root)) continue;
    const filterArtifacts = filterRegistryArtifacts(layer, "events");
    const files = readdirSync(root)
      .filter((file) => (filterArtifacts ? isRegistryYaml(file) : /\.ya?ml$/.test(file)))
      .sort();
    for (const file of files) {
      const path = join(root, file);
      const id = basename(file).replace(/\.ya?ml$/, "");
      const read = readEventSchema(path);
      if (!read.ok) {
        problems?.push(...read.problems.map(formatProblem));
        continue;
      }
      if (read.value.id !== undefined && read.value.id !== id) {
        problems?.push(`${path}: id "${read.value.id}" must match the file name "${id}"`);
        continue;
      }
      decls.set(id, { id, path, key: read.value.key, definition: read.value.schema, schema: jsonSchema(read.value.schema) });
    }
  }
  return decls;
}

export function eventPayloadProblem(decl: EventDecl, payload: Record<string, unknown>): string | null {
  const result = decl.schema.safeParse(payload);
  if (result.success) return null;
  return result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}
