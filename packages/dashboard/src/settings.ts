import {
  ACTION_IDS,
  actionOf,
  conflictOf,
  defaultBindings,
  isActionId,
  isValidSequence,
  type ActionId,
  type Bindings,
  type ShortcutOverrides,
} from "./shortcuts";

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
  usageStatusVisible: boolean;
  timeFormat: TimeFormat;
  shortcutsEnabled: boolean;
  shortcuts: ShortcutOverrides;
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
  usageStatusVisible: false,
  timeFormat: "auto",
  shortcutsEnabled: true,
  shortcuts: {},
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

function pick<K extends Exclude<keyof Settings, "shortcuts">>(pass: Pass, key: K, parser: Parser<Settings[K]>): Settings[K] {
  if (!(key in pass.src)) return DEFAULT_SETTINGS[key];
  const value = parser(pass.src[key]);
  if (value === undefined) {
    pass.problems.push(`${key}: invalid value`);
    return DEFAULT_SETTINGS[key];
  }
  pass.recognised += 1;
  return value;
}

function parseShortcuts(pass: Pass): ShortcutOverrides {
  const raw = pass.src["shortcuts"];
  if (raw === undefined) return {};
  if (!isRecord(raw)) {
    pass.problems.push("shortcuts: expected an object");
    return {};
  }
  pass.recognised += 1;
  const next: ShortcutOverrides = {};
  const effective = defaultBindings();
  for (const [key, value] of Object.entries(raw)) {
    if (!isActionId(key)) {
      pass.problems.push(`shortcuts.${key}: unknown action`);
      continue;
    }
    accept(pass, { next, effective }, key, value);
  }
  return next;
}

function accept(pass: Pass, target: { next: ShortcutOverrides; effective: Bindings }, id: ActionId, value: unknown): void {
  const { next, effective } = target;
  if (value === null) {
    next[id] = null;
    effective[id] = null;
    return;
  }
  if (typeof value !== "string" || !isValidSequence(value)) {
    pass.problems.push(`shortcuts.${id}: invalid binding`);
    return;
  }
  const clash = conflictOf(effective, id, value);
  if (clash !== null) {
    pass.problems.push(`shortcuts.${id}: conflicts with ${actionOf(clash).label}`);
    return;
  }
  effective[id] = value;
  if (value !== actionOf(id).binding) next[id] = value;
}

export function parseSettings(raw: unknown): ParseResult {
  if (!isRecord(raw)) return { settings: DEFAULT_SETTINGS, problems: ["settings: expected an object"], recognised: 0 };
  const pass: Pass = { src: raw, problems: [], recognised: 0 };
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
    usageStatusVisible: pick(pass, "usageStatusVisible", bool),
    timeFormat: pick(pass, "timeFormat", oneOf(TIME_FORMATS)),
    shortcutsEnabled: pick(pass, "shortcutsEnabled", bool),
    shortcuts: parseShortcuts(pass),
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
  return ACTION_IDS.filter((id) => settings.shortcuts[id] !== undefined).length;
}
