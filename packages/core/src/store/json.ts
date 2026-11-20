export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

export function recordFromText(text: string | null | undefined): Record<string, unknown> {
  return text === null || text === undefined ? {} : recordOf(parseJson(text));
}

export function stringsFromText(text: string | null): string[] | null {
  if (text === null) return null;
  const value = parseJson(text);
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : null;
}

export function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
