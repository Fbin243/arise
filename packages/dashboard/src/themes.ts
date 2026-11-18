import type { ThemeId } from "./settings";

export interface ThemeInfo {
  id: ThemeId;
  label: string;
  hint: string;
  accent: string;
  look: "system" | "shadow" | "ember" | "jade" | "light" | "split";
}

const SYSTEM: ThemeInfo = { id: "system", label: "System", hint: "Solo Leveling dark, the default", accent: "#5cc8f5", look: "system" };

export const THEMES: readonly ThemeInfo[] = [
  SYSTEM,
  { id: "shadow", label: "Shadow Monarch", hint: "Violet accent", accent: "#9b6dff", look: "shadow" },
  { id: "ember", label: "Ember", hint: "Amber accent", accent: "#f5a524", look: "ember" },
  { id: "jade", label: "Jade", hint: "Green accent", accent: "#34d399", look: "jade" },
  { id: "light", label: "Light", hint: "High-contrast light", accent: "#0a62a8", look: "light" },
  { id: "auto", label: "Follow OS", hint: "Light or dark with the system", accent: "#5cc8f5", look: "split" },
];

export function themeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? SYSTEM;
}
