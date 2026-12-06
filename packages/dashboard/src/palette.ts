import { NAV } from "./nav";
import type { Tab } from "./router";
import { ACTIONS, type Keymap } from "./keymap";

export type PaletteCommand = "newQuest" | "models" | "sidebar" | "help" | "customise";

export type PaletteTarget = { kind: "tab"; tab: Tab; id: string | null } | { kind: "command"; command: PaletteCommand };

export type PaletteGroup = "Pages" | "Actions" | "Items";

export interface PaletteEntry {
  key: string;
  group: PaletteGroup;
  label: string;
  hint: string;
  keys: readonly string[];
  target: PaletteTarget;
}

export interface PaletteItem {
  tab: Tab;
  id: string;
  label: string;
  hint: string;
}

export const PALETTE_LIMIT = 40;

const COMMANDS: { command: PaletteCommand; label: string; action: string | null }[] = [
  { command: "newQuest", label: "New quest", action: "focusPrompt" },
  { command: "models", label: "Models and providers", action: "models" },
  { command: "sidebar", label: "Toggle sidebar", action: "toggleSidebar" },
  { command: "help", label: "Keymap", action: "help" },
  { command: "customise", label: "Customise keymap", action: null },
];

function keysFor(keymap: Keymap, tab: Tab | null, action: string | null): readonly string[] {
  const found = ACTIONS.find((a) => (tab !== null ? a.tab === tab : a.id === action));
  return found === undefined ? [] : keymap[found.id];
}

export function staticEntries(keymap: Keymap): PaletteEntry[] {
  const pages = NAV.flatMap((group) =>
    group.items.map(
      (item): PaletteEntry => ({
        key: `page:${item.tab}`,
        group: "Pages",
        label: item.label,
        hint: group.label,
        keys: keysFor(keymap, item.tab, null),
        target: { kind: "tab", tab: item.tab, id: null },
      }),
    ),
  );
  const commands = COMMANDS.map(
    (c): PaletteEntry => ({
      key: `command:${c.command}`,
      group: "Actions",
      label: c.label,
      hint: "",
      keys: keysFor(keymap, null, c.action),
      target: { kind: "command", command: c.command },
    }),
  );
  return [...pages, ...commands];
}

export function itemEntries(items: PaletteItem[]): PaletteEntry[] {
  return items.map((item) => ({
    key: `item:${item.tab}:${item.id}`,
    group: "Items",
    label: item.label,
    hint: item.hint,
    keys: [],
    target: { kind: "tab", tab: item.tab, id: item.id },
  }));
}

export function scoreOf(query: string, label: string, hint: string): number | null {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t !== "");
  if (terms.length === 0) return 0;
  const lower = label.toLowerCase();
  const extra = hint.toLowerCase();
  let total = 0;
  for (const term of terms) {
    if (lower.startsWith(term)) total += 0;
    else if (lower.split(/[\s\-_/.:]+/).some((w) => w.startsWith(term))) total += 1;
    else if (lower.includes(term)) total += 2;
    else if (extra.includes(term)) total += 3;
    else return null;
  }
  return total;
}

export function rank(query: string, entries: PaletteEntry[], limit: number = PALETTE_LIMIT): PaletteEntry[] {
  const scored = entries.flatMap((entry, index) => {
    const score = scoreOf(query, entry.label, entry.hint);
    return score === null ? [] : [{ entry, score, index }];
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.entry);
}

export function visibleEntries(query: string, fixed: PaletteEntry[], items: PaletteEntry[]): PaletteEntry[] {
  const trimmed = query.trim();
  if (trimmed === "") return fixed;
  const exact = items.find(({ target }) => target.kind === "tab" && target.tab === "quests" && target.id === trimmed);
  const entries = [...fixed, ...items];
  if (exact === undefined) return rank(trimmed, entries);
  return [exact, ...rank(trimmed, entries.filter((entry) => entry.key !== exact.key), PALETTE_LIMIT - 1)];
}
