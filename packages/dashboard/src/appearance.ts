import { inkFor, mixHex } from "./color";
import type { MonoFont, Settings, ThemeId, UiFont } from "./settings";

export type ResolvedTheme = Exclude<ThemeId, "auto">;

export interface Appearance {
  attributes: Record<string, string>;
  properties: Record<string, string>;
}

interface FontStack {
  body: string;
  heading: string;
}

const PLEX_SANS = `"IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, sans-serif`;
const SYSTEM_SANS = `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const SERIF = `ui-serif, Georgia, "Times New Roman", serif`;

export const UI_FONT_STACKS: Record<UiFont, FontStack> = {
  display: { body: PLEX_SANS, heading: `"Chakra Petch", "Arial Narrow", ui-sans-serif, sans-serif` },
  plex: { body: PLEX_SANS, heading: PLEX_SANS },
  system: { body: SYSTEM_SANS, heading: SYSTEM_SANS },
  serif: { body: SERIF, heading: SERIF },
};

export const MONO_FONT_STACKS: Record<MonoFont, string> = {
  plex: `"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace`,
  system: `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`,
};

export const APPEARANCE_PROPERTIES = [
  "font-size",
  "--font-ui",
  "--font-heading",
  "--font-mono",
  "--leading-body",
  "--lane-min",
  "--color-accent",
  "--color-accent-hi",
  "--color-accent-ink",
] as const;

const BASE_FONT_PX = 14;
const ROOT_PX = 16;

export function resolveTheme(theme: ThemeId, prefersLight: boolean): ResolvedTheme {
  if (theme !== "auto") return theme;
  return prefersLight ? "light" : "system";
}

function accentProperties(accent: string, theme: ResolvedTheme): Record<string, string> {
  const hover = theme === "light" ? mixHex(accent, "#000000", 0.25) : mixHex(accent, "#ffffff", 0.25);
  return { "--color-accent": accent, "--color-accent-hi": hover, "--color-accent-ink": inkFor(accent) };
}

export function appearanceOf(settings: Settings, prefersLight: boolean): Appearance {
  const theme = resolveTheme(settings.theme, prefersLight);
  const stack = UI_FONT_STACKS[settings.uiFont];
  const properties: Record<string, string> = {
    "font-size": `${(settings.fontSize * ROOT_PX) / BASE_FONT_PX}px`,
    "--font-ui": stack.body,
    "--font-heading": stack.heading,
    "--font-mono": MONO_FONT_STACKS[settings.monoFont],
    "--leading-body": settings.leading === "compact" ? "1.35" : "1.5",
    "--lane-min": `${settings.laneWidth}px`,
  };
  if (settings.accent !== null) Object.assign(properties, accentProperties(settings.accent, theme));
  return {
    attributes: {
      "data-theme": theme,
      "data-density": settings.density,
      "data-motion": settings.motion,
      "data-caps": settings.caps ? "on" : "off",
      "data-sidebar": settings.sidebarCollapsed ? "collapsed" : "open",
    },
    properties,
  };
}

export interface StyleTarget {
  setAttribute: (name: string, value: string) => void;
  style: { setProperty: (name: string, value: string) => void; removeProperty: (name: string) => string };
}

export function applyAppearance(root: StyleTarget, appearance: Appearance): void {
  for (const [name, value] of Object.entries(appearance.attributes)) root.setAttribute(name, value);
  for (const name of APPEARANCE_PROPERTIES) {
    const value = appearance.properties[name];
    if (value === undefined) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
}
