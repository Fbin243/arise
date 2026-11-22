import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { z } from "zod";
import { jsonSchema } from "../actions/json-schema.js";
import { readEventSchema } from "./concept-file.js";
import type { Layer } from "./load.js";

export interface EventDecl {
  id: string;
  path: string;
  key: string | undefined;
  definition: Record<string, unknown>;
  schema: z.ZodType<Record<string, unknown>>;
}

export function loadEventDecls(layers: Layer[]): Map<string, EventDecl> {
  const decls = new Map<string, EventDecl>();
  for (const layer of layers) {
    const root = join(layer.dir, "events");
    if (!existsSync(root)) continue;
    for (const file of readdirSync(root)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort()) {
      const path = join(root, file);
      const id = basename(file).replace(/\.ya?ml$/, "");
      const read = readEventSchema(path);
      if (!read.ok || (read.value.id !== undefined && read.value.id !== id)) continue;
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
