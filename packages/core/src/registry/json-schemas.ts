import type { ActionDefinition } from "@arise/sdk/plugin";
import { toJSONSchema } from "zod/v4";
import { zodToJsonSchema } from "zod-to-json-schema";
import { ARISE_KIND } from "./schemas/common.js";
import { type Concept, CONCEPT_SCHEMAS, SCHEMA_CONCEPTS } from "./schemas/kinds.js";
import { WaitTriggersSchema } from "./action-options.js";

type Json = Record<string, unknown>;

const SCHEMA_BASE = "https://json-schema.org/draft/2020-12/schema";

export interface SchemaSources {
  actions?: readonly ActionDefinition[];
  manifests?: ReadonlyArray<{ id: string; with: Json }>;
}

export const SCHEMA_ID_PREFIX = "https://arise.dev/schemas/";

function isRecord(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function optionsSchema(def: ActionDefinition): Json {
  const raw = zodToJsonSchema(def.options, { $refStrategy: "none" }) as Json;
  const { $schema: _ignored, ...rest } = raw;
  if (def.id === "wait" && isRecord(rest["properties"])) {
    rest["properties"]["triggers"] = toJSONSchema(WaitTriggersSchema, { io: "input", unrepresentable: "any" });
  }
  return rest;
}

function perAction(sources: SchemaSources): Array<{ id: string; schema: Json }> {
  const byId = new Map<string, Json>();
  for (const def of sources.actions ?? []) byId.set(def.id, optionsSchema(def));
  for (const manifest of sources.manifests ?? []) byId.set(manifest.id, manifest.with);
  return [...byId].sort(([a], [b]) => a.localeCompare(b)).map(([id, schema]) => ({ id, schema }));
}

function enrich(node: unknown, actions: Array<{ id: string; schema: Json }>, scoped = false): void {
  if (Array.isArray(node)) {
    for (const item of node) enrich(item, actions, scoped);
    return;
  }
  if (!isRecord(node)) return;
  const children = Object.values(node);
  const props = node["properties"];
  if (isRecord(props) && isRecord(props["uses"]) && isRecord(props["with"]) && props["uses"]["type"] === "string") {
    const available = actions.filter((action) => scoped || action.id !== "wait.resolve");
    props["uses"] = { ...props["uses"], examples: available.map((a) => a.id), ...(scoped ? {} : { not: { const: "wait.resolve" } }) };
    node["allOf"] = available.map((action) => ({
      if: { properties: { uses: { const: action.id } }, required: ["uses"] },
      ["then"]: { properties: { with: action.schema } },
    }));
  }
  for (const value of children) enrich(value, actions, scoped);
}

export function conceptSchema(concept: Concept, sources: SchemaSources = {}): Json {
  const schema = toJSONSchema(CONCEPT_SCHEMAS[concept], { io: "input", unrepresentable: "any" }) as Json;
  const doc: Json = { $schema: SCHEMA_BASE, $id: `${SCHEMA_ID_PREFIX}${concept}.schema.json`, title: `arise ${concept}`, ...schema };
  if (concept === "pipelines" || concept === "triggers" || concept === "cron" || concept === "webhooks" || concept === "watchers") {
    const all = perAction(sources);
    const callable = all.filter((action) => action.id !== "pipeline.call");
    const actions = concept === "pipelines" ? all : callable;
    const wait = all.find((action) => action.id === "wait");
    const waitProps = wait?.schema["properties"];
    if (isRecord(waitProps))
      enrich(
        waitProps["triggers"],
        callable.filter((action) => action.id !== "wait"),
        true,
      );
    enrich(doc, actions);
  }
  return doc;
}

export function configJsonSchemas(sources: SchemaSources = {}): Record<string, Json> {
  return Object.fromEntries(SCHEMA_CONCEPTS.map((concept) => [concept, conceptSchema(concept, sources)]));
}

export interface SchemaViolation {
  path: string;
  message: string;
}

const EXPR_FIELDS = new Set(["if", "when"]);
const PATH_FIELDS = new Set(["run", "parser", "filter", "send"]);
const TEMPLATE_FIELDS = new Set(["prompt", "dedupeKey", "key", "checkpoint", "exhausted", "message"]);
const MUST_BE_TEMPLATE = new Set(["prompt", "dedupeKey", "checkpoint", "exhausted"]);

function visitProps(node: Json, path: string, out: SchemaViolation[], onProperty: (key: string, child: Json, where: string) => void): void {
  const props = node["properties"];
  if (!isRecord(props)) return;
  for (const [key, child] of Object.entries(props)) {
    if (isRecord(child)) onProperty(key, child, `${path}.${key}`);
  }
  if ((node["additionalProperties"] === undefined || node["additionalProperties"] === true) && node["type"] === "object") {
    out.push({ path, message: "object accepts unknown keys (every object must be strict)" });
  }
}

function visit(node: unknown, path: string, out: SchemaViolation[], onProperty: (key: string, child: Json, where: string) => void): void {
  if (Array.isArray(node)) {
    node.forEach((item, i) => visit(item, `${path}[${String(i)}]`, out, onProperty));
    return;
  }
  if (!isRecord(node)) return;
  visitProps(node, path, out, onProperty);
  for (const [key, value] of Object.entries(node)) {
    if (key !== "allOf") visit(value, key === "properties" ? path : `${path}.${key}`, out, onProperty);
  }
}

function kindOf(child: Json): unknown {
  if (child[ARISE_KIND] !== undefined) return child[ARISE_KIND];
  for (const key of ["anyOf", "oneOf"]) {
    const options = child[key];
    if (Array.isArray(options)) {
      const found = options.find((o) => isRecord(o) && o[ARISE_KIND] !== undefined);
      if (isRecord(found)) return found[ARISE_KIND];
    }
  }
  const items = child["items"];
  return isRecord(items) ? items[ARISE_KIND] : undefined;
}

function note(at: { where: string; out: SchemaViolation[] }, message: string): void {
  at.out.push({ path: at.where, message });
}

function checkKind(key: string, kind: unknown, at: { where: string; out: SchemaViolation[] }): void {
  if (kind === "expr" && !EXPR_FIELDS.has(key)) note(at, "only if and when may hold an expression");
  if (kind === "template" && !TEMPLATE_FIELDS.has(key)) note(at, `${key} is not an approved template field`);
  if (kind === "path" && !PATH_FIELDS.has(key)) note(at, `${key} is not a script path field`);
  if (kind === "event" && key !== "when") note(at, `${key} is not an event name field`);
}

function checkRequired(key: string, child: Json, kind: unknown, at: { where: string; out: SchemaViolation[] }): void {
  const isString = child["type"] === "string" || Array.isArray(child["anyOf"]) || child["type"] === "array";
  if (EXPR_FIELDS.has(key) && kind !== "expr" && kind !== "event" && (child["type"] === "string" || isString)) {
    note(at, `${key} must be marked as an expression (or as an event name)`);
  }
  if (PATH_FIELDS.has(key) && child["type"] === "string" && kind !== "path") note(at, `${key} must be marked as a script path`);
  if (MUST_BE_TEMPLATE.has(key) && child["type"] === "string" && kind !== "template") note(at, `${key} must be marked as a template field`);
}

function checkField(key: string, child: Json, at: { where: string; out: SchemaViolation[] }): void {
  const kind = kindOf(child);
  checkKind(key, kind, at);
  checkRequired(key, child, kind, at);
}

export function schemaViolations(concept: Concept, schema: Json): SchemaViolation[] {
  const out: SchemaViolation[] = [];
  visit(schema, concept, out, (key, child, where) => checkField(key, child, { where, out }));
  return out;
}
