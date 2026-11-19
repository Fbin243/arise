const MAX = 72;

export function shortTitle(title: string): string {
  const line = title.trim().replace(/\s+/g, " ");
  if (line.length <= MAX) return line;
  const cut = line.slice(0, MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
