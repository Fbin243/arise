export const PAGE_SIZES: readonly number[] = [10, 25, 50, 100];
export const DEFAULT_PAGE_SIZE = 10;

export interface PageSlice {
  page: number;
  pages: number;
  from: number;
  to: number;
  total: number;
}

export function pageCount(total: number, size: number): number {
  if (size <= 0) return 1;
  return Math.max(1, Math.ceil(total / size));
}

export function clampPage(page: number, total: number, size: number): number {
  const last = pageCount(total, size);
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.trunc(page)), last);
}

export function sliceOf(page: number, total: number, size: number): PageSlice {
  const current = clampPage(page, total, size);
  const from = total === 0 ? 0 : (current - 1) * size + 1;
  const to = Math.min(total, current * size);
  return { page: current, pages: pageCount(total, size), from, to, total };
}

export function pageItems<T>(items: readonly T[], page: number, size: number): T[] {
  const current = clampPage(page, items.length, size);
  return items.slice((current - 1) * size, current * size);
}

export type PageToken = number | "gap-start" | "gap-end";

export function pageTokens(page: number, pages: number): PageToken[] {
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
  const wanted = new Set<number>([1, 2, page, pages - 1, pages]);
  const sorted = [...wanted].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const tokens: PageToken[] = [];
  let previous = 0;
  for (const n of sorted) {
    if (n - previous > 1) tokens.push(tokens.includes("gap-start") ? "gap-end" : "gap-start");
    tokens.push(n);
    previous = n;
  }
  return tokens;
}

export function parsePage(input: string, pages: number): number | null {
  const n = Number(input.trim());
  if (input.trim() === "" || !Number.isInteger(n)) return null;
  return Math.min(Math.max(1, n), pages);
}
