import { parse } from "yaml";
import { ConfigError } from "./fsm/errors.js";
import { unsupportedHint } from "./registry/diagnose.js";
import { type AriseConfig as ConfigDoc, ConfigSchema } from "./registry/schemas/config.js";

export type AriseConfig = ConfigDoc;

export function moduleSettings(config: AriseConfig): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(config.modules).map(([id, cfg]) => [id, { ...cfg }]));
}

export function parseConfigObject(raw: unknown): { config: AriseConfig } {
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.flatMap((issue) =>
      issue.code === "unrecognized_keys"
        ? issue.keys.map(
            (key) =>
              `${[...issue.path, key].map(String).join(".")} unsupported key${unsupportedHint(key, issue.path) === undefined ? "" : `, ${unsupportedHint(key, issue.path)}`}`,
          )
        : [`${issue.path.map(String).join(".") || "(root)"} ${issue.message}`],
    );
    throw new ConfigError(`config invalid: ${problems.join("; ")}`);
  }
  return { config: parsed.data };
}

export function parseConfig(yamlText: string): AriseConfig {
  return parseConfigObject(parse(yamlText) ?? {}).config;
}
