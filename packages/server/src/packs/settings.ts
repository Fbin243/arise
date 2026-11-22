import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { type PackSettings, PacksSettingsSchema } from "./discover.js";

export const PACKS_KEY = "packs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function withoutPacks(raw: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(raw).filter(([key]) => key !== PACKS_KEY));
}

function readRaw(file: string): unknown {
  if (!existsSync(file)) return undefined;
  const doc: unknown = parse(readFileSync(file, "utf8"));
  return isRecord(doc) ? doc[PACKS_KEY] : undefined;
}

export interface SettingsRead {
  settings: PackSettings;
  problems: string[];
}

function parseOne(file: string): SettingsRead {
  let raw: unknown;
  try {
    raw = readRaw(file);
  } catch (error) {
    return { settings: {}, problems: [`${file}: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (raw === undefined || raw === null) return { settings: {}, problems: [] };
  const parsed = PacksSettingsSchema.safeParse(raw);
  if (parsed.success) return { settings: parsed.data, problems: [] };
  return { settings: {}, problems: parsed.error.issues.map((issue) => `${file}: packs.${issue.path.join(".")}: ${issue.message}`) };
}

export function readPackSettings(home: string | null, projectDir: string | null): SettingsRead {
  const user = home === null ? { settings: {}, problems: [] } : parseOne(join(home, "config.yaml"));
  const project = projectDir === null ? { settings: {}, problems: [] } : parseOne(join(projectDir, ".arise", "config.yaml"));
  return { settings: { ...user.settings, ...project.settings }, problems: [...user.problems, ...project.problems] };
}
