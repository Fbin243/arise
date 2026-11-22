export function clampTo(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function stepBy(value: number, direction: 1 | -1, range: { min: number; max: number; step: number }): number {
  const { min, max, step } = range;
  const offset = (value - min) / step;
  const index = direction === 1 ? Math.floor(offset) + 1 : Math.ceil(offset) - 1;
  return clampTo(min + index * step, min, max);
}

export function parseEntry(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.round(n) : null;
}
