export function stepIndex(key: string, index: number, count: number): number {
  if (count === 0) return -1;
  switch (key) {
    case "ArrowDown":
      return Math.min(index + 1, count - 1);
    case "ArrowUp":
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

export function placeMenu(rect: { top: number; bottom: number; left: number; width: number }, viewport: number): Placement {
  const below = viewport - rect.bottom - EDGE;
  const above = rect.top - EDGE;
  const up = below < FLIP_BELOW && above > below;
  const maxHeight = Math.min(MENU_MAX, up ? above : below);
  if (up) return { bottom: viewport - rect.top + GAP, left: rect.left, minWidth: rect.width, maxHeight };
  return { top: rect.bottom + GAP, left: rect.left, minWidth: rect.width, maxHeight };
}
