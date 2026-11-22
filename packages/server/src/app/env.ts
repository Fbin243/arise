import type { SecretsPort } from "@arise/sdk/ports";

export interface AppEnv extends SecretsPort {
  set(name: string, value: string | null): void;
  inherited(): Record<string, string>;
}

export function createEnv(initial: Record<string, string | undefined> = {}): AppEnv {
  const values = new Map<string, string>();
  for (const [name, value] of Object.entries(initial)) if (value !== undefined) values.set(name, value);
  return {
    get: (name) => values.get(name),
    set(name, value) {
      if (value === null) values.delete(name);
      else values.set(name, value);
    },
    inherited: () => Object.fromEntries(values),
  };
}

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}
