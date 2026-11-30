import Ajv from "ajv";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { valid, validRange } from "semver";
import { parse } from "yaml";
import { z } from "zod";

export const MANIFEST_FILE = "arise-pack.yaml";

export const PACK_ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;
const INTEGRATION_ID = /^[a-z0-9][a-z0-9._-]*$/;
const ENTRY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const BIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

export const EXPORT_KINDS = [
  "agents",
  "pipelines",
  "triggers",
  "cron",
  "actions",
  "watchers",
  "webhooks",
  "channels",
  "guardrails",
  "skills",
  "mcps",
  "events",
] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

const packId = z.string().regex(PACK_ID, "a pack id looks like owner/name (lowercase letters, digits, . _ -)");
const range = z.string().refine((value) => validRange(value) !== null, "not a valid semver range");
const integrationId = z.string().regex(INTEGRATION_ID, "an integration id such as github (lowercase letters, digits, . _ -, no slash)");
const envName = z.string().regex(ENV_NAME, "an environment variable name such as ZENDESK_TOKEN");
const entryList = z.array(z.string().regex(ENTRY_NAME)).default([]);

const jsonSchema = z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
  if (value["type"] !== "object") {
    ctx.addIssue({ code: "custom", message: "config must be a JSON schema with type: object" });
    return;
  }
  try {
    new Ajv({ allErrors: true, strict: false }).compile(value);
  } catch (error) {
    ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : String(error) });
  }
});

export const ManifestSchema = z.strictObject({
  id: packId,
  version: z.string().refine((value) => valid(value) === value, "version must be an exact semver such as 1.4.0"),
  arise: range,
  description: z.string().default(""),
  requires: z
    .strictObject({
      packs: z.record(packId, range).default({}),
      sources: z.record(packId, z.string().min(1)).default({}),
      integrations: z.array(integrationId).default([]),
      env: z.array(envName).default([]),
      bins: z.array(z.string().regex(BIN_NAME)).default([]),
    })
    .prefault({}),
  conflicts: z.record(packId, range).default({}),
  permissions: z
    .strictObject({
      network: z.array(z.string().min(1)).default([]),
      workspace: z.enum(["none", "read", "write"]).default("none"),
      repo: z.boolean().default(false),
      secrets: z.array(envName).default([]),
    })
    .prefault({}),
  config: jsonSchema.optional(),
  exports: z
    .strictObject(Object.fromEntries(EXPORT_KINDS.map((kind) => [kind, entryList])) as Record<ExportKind, typeof entryList>)
    .prefault({}),
});

export type Manifest = z.output<typeof ManifestSchema>;

export interface ManifestRead {
  manifest: Manifest | undefined;
  problems: string[];
}

function describe(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${MANIFEST_FILE}: ${issue.path.length === 0 ? "(root)" : issue.path.join(".")}: ${issue.message}`);
}

export function parseManifest(text: string): ManifestRead {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (error) {
    return { manifest: undefined, problems: [`${MANIFEST_FILE}: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const parsed = ManifestSchema.safeParse(doc ?? {});
  return parsed.success ? { manifest: parsed.data, problems: [] } : { manifest: undefined, problems: describe(parsed.error) };
}

export function readManifest(dir: string): ManifestRead {
  const file = join(dir, MANIFEST_FILE);
  if (!existsSync(file)) return { manifest: undefined, problems: [`${MANIFEST_FILE} is missing in ${dir}`] };
  return parseManifest(readFileSync(file, "utf8"));
}

export interface ResolvedConfig {
  value: Record<string, unknown>;
  problems: string[];
}

export function resolveConfig(manifest: Manifest, config: Record<string, unknown>): ResolvedConfig {
  const value = structuredClone(config);
  const schema = manifest.config;
  if (schema === undefined) {
    const problems = Object.keys(config).length === 0 ? [] : [`pack ${manifest.id} declares no config schema but config was given`];
    return { value, problems };
  }
  const check = new Ajv({ allErrors: true, strict: false, useDefaults: true }).compile(schema);
  if (check(value)) return { value, problems: [] };
  const problems = (check.errors ?? []).map(
    (e) => `config ${e.instancePath === "" ? "(root)" : e.instancePath}: ${e.message ?? "invalid"}`,
  );
  return { value, problems };
}
