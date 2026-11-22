import { parse } from "yaml";
import { ConfigError } from "./fsm/errors.js";
import { dropUnknown } from "./registry/diagnose.js";
import { normalizeConfig } from "./registry/normalize.js";
import { isRaw } from "./registry/normalize-support.js";
import { type AriseConfig as ConfigDoc, CONFIG_VERSION, ConfigSchema } from "./registry/schemas/config.js";

export type AriseConfig = ConfigDoc;

export function moduleSettings(config: AriseConfig): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(config.modules).map(([id, cfg]) => [id, { ...cfg }]));
}

function describe(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return issues.map((i) => `${i.path.map(String).join(".") || "(root)"} ${i.message}`).join("; ");
}

function parseStrict(raw: Record<string, unknown>): AriseConfig {
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) throw new ConfigError(`config invalid: ${describe(parsed.error.issues)}`);
  return parsed.data;
}

function parseLegacy(raw: Record<string, unknown>): { config: AriseConfig; ignored: string[] } {
  let value: unknown = raw;
  const ignored: string[] = [];
  for (let round = 0; round < 6; round++) {
    const parsed = ConfigSchema.safeParse(value);
    if (parsed.success) return { config: parsed.data, ignored };
    const other = parsed.error.issues.filter((issue) => issue.code !== "unrecognized_keys");
    if (other.length > 0) throw new ConfigError(`config invalid: ${describe(other)}`);
    const next = dropUnknown(value, parsed.error.issues);
    ignored.push(...next.dropped);
    value = next.value;
  }
  throw new ConfigError("config invalid: too many unknown keys");
}

export function parseConfigObject(raw: unknown): { config: AriseConfig; notes: string[] } {
  const base = isRaw(raw) ? raw : {};
  if (base["configVersion"] === CONFIG_VERSION) return { config: parseStrict(base), notes: [] };
  const normalized = normalizeConfig(base);
  const { config, ignored } = parseLegacy(normalized.raw);
  return { config, notes: [...normalized.notes, ...ignored.map((key) => `config key "${key}" is unknown and ignored`)] };
}

export function parseConfig(yamlText: string): AriseConfig {
  return parseConfigObject(parse(yamlText) ?? {}).config;
}
