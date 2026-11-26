export function stepIndex(key: string, index: number, count: number): number {
  if (count === 0) return -1;
  switch (key) {
    case "ArrowDown":
    case "j":
      return Math.min(index + 1, count - 1);
    case "ArrowUp":
    case "k":
      return Math.max(index - 1, 0);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return index;
  }
}

export function matchIndex(labels: readonly string[], from: number, query: string): number {
  const needle = query.toLowerCase();
  if (needle === "" || labels.length === 0) return -1;
  const start = needle.length > 1 ? Math.max(from, 0) : from + 1;
  for (let step = 0; step < labels.length; step += 1) {
    const i = (start + step) % labels.length;
    if (labels[i]?.toLowerCase().startsWith(needle) === true) return i;
  }
  return -1;
}

export const SEARCH_MIN = 8;

export function filterIndexes(items: readonly { label: string; group?: string | undefined }[], query: string): number[] {
  const needle = query.trim().toLowerCase();
  const all = items.map((_, i) => i);
  if (needle === "") return all;
  return all.filter((i) => {
    const item = items[i];
    return item !== undefined && `${item.group ?? ""} ${item.label}`.toLowerCase().includes(needle);
  });
}

export interface Placement {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxHeight: number;
}

const MENU_MAX = 288;
const GAP = 4;
const EDGE = 8;
const FLIP_BELOW = 160;

export function placeMenu(rect: { top: number; bottom: number; left: number; width: number }, viewport: number, viewportWidth?: number): Placement {
  const below = viewport - rect.bottom - EDGE;
  const above = rect.top - EDGE;
  const up = below < FLIP_BELOW && above > below;
  const maxHeight = Math.max(0, Math.min(MENU_MAX, (up ? above : below) - GAP));
  const minWidth = Math.min(rect.width, Math.max(0, (viewportWidth ?? Number.POSITIVE_INFINITY) - EDGE * 2));
  const left = Math.max(EDGE, Math.min(rect.left, (viewportWidth ?? Number.POSITIVE_INFINITY) - minWidth - EDGE));
  if (up) return { bottom: Math.max(EDGE, viewport - rect.top + GAP), left, minWidth, maxHeight };
  return { top: Math.max(EDGE, rect.bottom + GAP), left, minWidth, maxHeight };
}

interface ElementBounds {
  getBoundingClientRect(): { top: number; bottom: number };
}

export function revealMenuOption(menu: ElementBounds & { scrollTop: number }, option: ElementBounds): void {
  const parent = menu.getBoundingClientRect();
  const child = option.getBoundingClientRect();
  if (child.top < parent.top) menu.scrollTop -= parent.top - child.top;
  else if (child.bottom > parent.bottom) menu.scrollTop += child.bottom - parent.bottom;
}

export type KeyAction = "open" | "open-query" | "type" | "navigate" | "pick" | "escape" | "tab" | "none";

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

const NAVIGATION = ["ArrowDown", "ArrowUp", "Home", "End", "j", "k"];

function printable(e: KeyLike): boolean {
  return e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
}

function closedAction(e: KeyLike, searchable: boolean): KeyAction {
  if (e.ctrlKey || e.metaKey || e.altKey || e.key === "h") return "none";
  if (NAVIGATION.includes(e.key) || e.key === "Enter" || e.key === " " || e.key === "l") return "open";
  if (!printable(e)) return "none";
  return searchable ? "open-query" : "type";
}

function openAction(e: KeyLike): KeyAction {
  if (e.ctrlKey || e.metaKey || e.altKey) return "none";
  if (NAVIGATION.includes(e.key)) return "navigate";
  if (e.key === "Enter" || e.key === " " || e.key === "l") return "pick";
  if (e.key === "Escape" || e.key === "h") return "escape";
  if (e.key === "Tab") return "tab";
  return printable(e) ? "type" : "none";
}

export function classifyKey(e: KeyLike, state: { open: boolean; searchable: boolean }): KeyAction {
  return state.open ? openAction(e) : closedAction(e, state.searchable);
}
