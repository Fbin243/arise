export function matchesQuery(query: string, ...fields: (string | null | undefined)[]): boolean {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t !== "");
  if (terms.length === 0) return true;
  const haystack = fields.map((f) => (f ?? "").toLowerCase()).join("\n");
  return terms.every((t) => haystack.includes(t));
}
