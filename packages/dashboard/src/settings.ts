import {
  ACTION_IDS,
  actionOf,
  conflictOf,
  defaultKeymap,
  isActionId,
  isValidSequence,
  sameKeys,
  type ActionId,
  type Keymap,
  type KeymapOverrides,
} from "./keymap";

export const SETTINGS_KEY = "arise.settings";
export const SETTINGS_VERSION = 1;

export const THEME_IDS = ["system", "shadow", "ember", "jade", "light", "auto"] as const;
export const UI_FONTS = ["display", "plex", "system", "serif"] as const;
export const MONO_FONTS = ["plex", "system"] as const;
export const LEADINGS = ["compact", "comfortable"] as const;
export const DENSITIES = ["compact", "comfortable"] as const;
export const MOTIONS = ["system", "reduce", "full"] as const;
export const TIME_FORMATS = ["auto", "12h", "24h"] as const;

export const FONT_SIZE = { min: 10, max: 20, fallback: 12 } as const;
export const LANE_WIDTH = { min: 160, max: 360, fallback: 200 } as const;
export const SIDEBAR_WIDTH = { min: 176, max: 420, fallback: 220 } as const;

export type ThemeId = (typeof THEME_IDS)[number];
export type UiFont = (typeof UI_FONTS)[number];
export type MonoFont = (typeof MONO_FONTS)[number];
export type Leading = (typeof LEADINGS)[number];
export type Density = (typeof DENSITIES)[number];
export type Motion = (typeof MOTIONS)[number];
export type TimeFormat = (typeof TIME_FORMATS)[number];

export interface Settings {
  theme: ThemeId;
  accent: string | null;
  uiFont: UiFont;
  monoFont: MonoFont;
  fontSize: number;
  leading: Leading;
  caps: boolean;
  density: Density;
  motion: Motion;
  laneWidth: number;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  usageStatusVisible: boolean;
  timeFormat: TimeFormat;
  keymapEnabled: boolean;
  keymap: KeymapOverrides;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  accent: null,
  uiFont: "display",
  monoFont: "plex",
  fontSize: FONT_SIZE.fallback,
  leading: "comfortable",
  caps: true,
  density: "compact",
  motion: "system",
  laneWidth: LANE_WIDTH.fallback,
  sidebarCollapsed: false,
  sidebarWidth: SIDEBAR_WIDTH.fallback,
  usageStatusVisible: false,
  timeFormat: "auto",
  keymapEnabled: true,
  keymap: {},
};

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface ParseResult {
  settings: Settings;
  problems: string[];
  recognised: number;
}

interface Pass {
  src: Record<string, unknown>;
  problems: string[];
  recognised: number;
}

type Parser<T> = (raw: unknown) => T | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(list: readonly T[]): Parser<T> {
  return (raw) => list.find((v) => v === raw);
}

function intBetween(min: number, max: number): Parser<number> {
  return (raw) => (typeof raw === "number" && Number.isInteger(raw) && raw >= min && raw <= max ? raw : undefined);
}

const bool: Parser<boolean> = (raw) => (typeof raw === "boolean" ? raw : undefined);

const accentParser: Parser<string | null> = (raw) => {
  if (raw === null) return null;
  return typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : undefined;
};

function pick<K extends Exclude<keyof Settings, "keymap">>(pass: Pass, key: K, parser: Parser<Settings[K]>): Settings[K] {
  if (!(key in pass.src)) return DEFAULT_SETTINGS[key];
  const value = parser(pass.src[key]);
  if (value === undefined) {
    pass.problems.push(`${key}: invalid value`);
    return DEFAULT_SETTINGS[key];
  }
  pass.recognised += 1;
  return value;
}

function legacyKeys(value: unknown): unknown {
  if (value === null) return [];
  return typeof value === "string" ? [value] : value;
}

function upgradeLegacy(raw: Record<string, unknown>): Record<string, unknown> {
  const { shortcuts, shortcutsEnabled, ...rest } = raw;
  const next: Record<string, unknown> = { ...rest };
  if (!("keymapEnabled" in raw) && shortcutsEnabled !== undefined) next["keymapEnabled"] = shortcutsEnabled;
  if (!("keymap" in raw) && isRecord(shortcuts)) {
    next["keymap"] = Object.fromEntries(
      Object.entries(shortcuts)
        .filter(([id]) => isActionId(id))
        .map(([id, value]) => [id, legacyKeys(value)]),
    );
  } else if (!("keymap" in raw) && shortcuts !== undefined) next["keymap"] = shortcuts;
  return next;
}

function parseKeymap(pass: Pass): KeymapOverrides {
  const raw = pass.src["keymap"];
  if (raw === undefined) return {};
  if (!isRecord(raw)) {
    pass.problems.push("keymap: expected an object");
    return {};
  }
  pass.recognised += 1;
  const next: KeymapOverrides = {};
  const effective = defaultKeymap();
  for (const [key, value] of Object.entries(raw)) {
    if (!isActionId(key)) {
      pass.problems.push(`keymap.${key}: unknown action`);
      continue;
    }
    accept(pass, { next, effective }, key, value);
  }
  return next;
}

function acceptKey(pass: Pass, effective: Keymap, id: ActionId, key: unknown): key is string {
  if (typeof key !== "string" || !isValidSequence(key)) {
    pass.problems.push(`keymap.${id}: invalid key`);
    return false;
  }
  const clash = conflictOf(effective, id, key);
  if (clash === null) return true;
  pass.problems.push(`keymap.${id}: ${key} conflicts with ${actionOf(clash).label}`);
  return false;
}

function accept(pass: Pass, target: { next: KeymapOverrides; effective: Keymap }, id: ActionId, value: unknown): void {
  const { next, effective } = target;
  if (!Array.isArray(value)) {
    pass.problems.push(`keymap.${id}: expected a list of keys`);
    return;
  }
  const keys: string[] = [];
  for (const key of value) {
    if (acceptKey(pass, effective, id, key) && !keys.includes(key)) keys.push(key);
  }
  if (value.length > 0 && keys.length === 0) return;
  effective[id] = keys;
  if (!sameKeys(keys, actionOf(id).keys)) next[id] = keys;
}

export function parseSettings(raw: unknown): ParseResult {
  if (!isRecord(raw)) return { settings: DEFAULT_SETTINGS, problems: ["settings: expected an object"], recognised: 0 };
  const pass: Pass = { src: upgradeLegacy(raw), problems: [], recognised: 0 };
  if ("version" in raw && raw["version"] !== SETTINGS_VERSION) pass.problems.push("version: unsupported");
  const settings: Settings = {
    theme: pick(pass, "theme", oneOf(THEME_IDS)),
    accent: pick(pass, "accent", accentParser),
    uiFont: pick(pass, "uiFont", oneOf(UI_FONTS)),
    monoFont: pick(pass, "monoFont", oneOf(MONO_FONTS)),
    fontSize: pick(pass, "fontSize", intBetween(FONT_SIZE.min, FONT_SIZE.max)),
    leading: pick(pass, "leading", oneOf(LEADINGS)),
    caps: pick(pass, "caps", bool),
    density: pick(pass, "density", oneOf(DENSITIES)),
    motion: pick(pass, "motion", oneOf(MOTIONS)),
    laneWidth: pick(pass, "laneWidth", intBetween(LANE_WIDTH.min, LANE_WIDTH.max)),
    sidebarCollapsed: pick(pass, "sidebarCollapsed", bool),
    sidebarWidth: pick(pass, "sidebarWidth", intBetween(SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max)),
    usageStatusVisible: pick(pass, "usageStatusVisible", bool),
    timeFormat: pick(pass, "timeFormat", oneOf(TIME_FORMATS)),
    keymapEnabled: pick(pass, "keymapEnabled", bool),
    keymap: parseKeymap(pass),
  };
  return { settings, problems: pass.problems, recognised: pass.recognised };
}

export function loadSettings(storage: StorageLike | null): Settings {
  if (storage === null) return DEFAULT_SETTINGS;
  try {
    const text = storage.getItem(SETTINGS_KEY);
    if (text === null) return DEFAULT_SETTINGS;
    return parseSettings(JSON.parse(text)).settings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function serializeSettings(settings: Settings): string {
  return JSON.stringify({ version: SETTINGS_VERSION, ...settings }, null, 2);
}

export function saveSettings(storage: StorageLike | null, settings: Settings): boolean {
  if (storage === null) return false;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify({ version: SETTINGS_VERSION, ...settings }));
    return true;
  } catch {
    return false;
  }
}

export type ImportResult = { ok: true; settings: Settings } | { ok: false; errors: string[] };

export function importSettings(text: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["Not valid JSON"] };
  }
  const result = parseSettings(raw);
  if (result.problems.length > 0) return { ok: false, errors: result.problems };
  if (result.recognised === 0) return { ok: false, errors: ["No recognised settings found"] };
  return { ok: true, settings: result.settings };
}

export function overriddenCount(settings: Settings): number {
  return ACTION_IDS.filter((id) => settings.keymap[id] !== undefined).length;
}
