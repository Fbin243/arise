import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseDocument } from "yaml";
import { ConfigSchema } from "@arise/core";
import { PacksSettingsSchema } from "../packs/discover.js";
import { withoutPacks } from "../packs/settings.js";
import { HttpError, type Target, assertWritable } from "./registry-store.js";
import type { QuestService } from "./quest-service.js";
import { configPathOf, configSnapshot, missingConfigRevision } from "./settings.js";

function configValue(raw: string): Record<string, unknown> {
  try {
    const doc = parseDocument(raw);
    if (doc.errors.length > 0) throw new Error(doc.errors.map((error) => error.message).join("\n"));
    const value: unknown = doc.contents === null ? {} : doc.toJS({ maxAliasCount: 100 });
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Config YAML must be a mapping");
    return value as Record<string, unknown>;
  } catch (error) {
    throw new HttpError(422, "invalid config YAML", [error instanceof Error ? error.message : String(error)]);
  }
}

function revisionConflict(path: string, expectedRevision: string | undefined) {
  if (expectedRevision === undefined) return;
  const { revision } = configSnapshot(path);
  return revision === expectedRevision ? undefined : { currentRevision: revision };
}

export function writeConfigYaml(
  engine: QuestService,
  target: Target,
  raw: string,
  expectedRevision?: string,
): { path: string; reloadProblems: string[] } | { currentRevision: string } {
  const path = configPathOf(target);
  const conflict = revisionConflict(path, expectedRevision);
  if (conflict !== undefined) return conflict;

  const value = configValue(raw);
  const parsed = ConfigSchema.safeParse(withoutPacks(value));
  if (!parsed.success) {
    throw new HttpError(
      422,
      "config validation failed",
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"} ${issue.message}`),
    );
  }
  if (value["packs"] !== undefined) {
    const packs = PacksSettingsSchema.safeParse(value["packs"]);
    if (!packs.success)
      throw new HttpError(
        422,
        "packs validation failed",
        packs.error.issues.map((issue) => `packs.${issue.path.join(".")} ${issue.message}`),
      );
  }
  assertWritable(path);
  if (expectedRevision === undefined || expectedRevision === missingConfigRevision) mkdirSync(dirname(path), { recursive: true });
  const latestConflict = revisionConflict(path, expectedRevision);
  if (latestConflict !== undefined) return latestConflict;
  writeFileSync(path, raw);
  return { path, reloadProblems: engine.reloadAll() };
}
