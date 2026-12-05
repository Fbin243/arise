function isFactObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseFacts(text: string): { ok: true; facts: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const value: unknown = JSON.parse(text);
    if (!isFactObject(value)) return { ok: false, error: "Facts must be a JSON object" };
    return { ok: true, facts: value };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Invalid JSON" };
  }
}

function sameFactValue(before: unknown, after: unknown): boolean {
  if (before === after) return true;
  if (Array.isArray(before) && Array.isArray(after)) {
    return before.length === after.length && before.every((value, index) => sameFactValue(value, after[index]));
  }
  if (isFactObject(before) && isFactObject(after)) {
    const entries = Object.entries(before);
    return entries.length === Object.keys(after).length &&
      entries.every(([key, value]) => Object.hasOwn(after, key) && sameFactValue(value, after[key]));
  }
  return false;
}

export function factsPatch(baseline: Record<string, unknown>, draft: Record<string, unknown>): Record<string, unknown> {
  const edits = Object.entries(draft).filter(([key, value]) =>
    !Object.hasOwn(baseline, key) || !sameFactValue(baseline[key], value));
  for (const key of Object.keys(baseline)) {
    if (!Object.hasOwn(draft, key)) edits.push([key, null]);
  }
  return Object.fromEntries(edits);
}
