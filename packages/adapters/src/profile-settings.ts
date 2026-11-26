import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ProfileSettings } from "@arise/sdk/ports";

export interface ProfileSettingsStore {
  read(): ProfileSettings;
  write(settings: ProfileSettings): ProfileSettings;
}

const DEFAULTS: ProfileSettings = { autoSwitch: false };

function parse(text: string): ProfileSettings {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return DEFAULTS;
  }
  if (typeof value !== "object" || value === null) return DEFAULTS;
  const autoSwitch = Object.entries(value).find(([key]) => key === "autoSwitch")?.[1];
  return { autoSwitch: autoSwitch === true };
}

export function memoryProfileSettings(initial: ProfileSettings = DEFAULTS): ProfileSettingsStore {
  let current = initial;
  return {
    read: () => current,
    write: (settings) => {
      current = { autoSwitch: settings.autoSwitch };
      return current;
    },
  };
}

export function fileProfileSettings(file: string): ProfileSettingsStore {
  return {
    read: () => (existsSync(file) ? parse(readFileSync(file, "utf8")) : DEFAULTS),
    write: (settings) => {
      const next = { autoSwitch: settings.autoSwitch };
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const staging = `${file}.${process.pid}.tmp`;
      writeFileSync(staging, `${JSON.stringify(next)}\n`, { mode: 0o600 });
      renameSync(staging, file);
      return next;
    },
  };
}
