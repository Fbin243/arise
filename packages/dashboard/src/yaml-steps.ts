export interface StepRange {
  line: number;
  start: number;
  end: number;
  text: string;
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function findStep(raw: string, id: string): StepRange | null {
  const head = new RegExp(`^(\\s*)-\\s+id:\\s*["']?${literal(id)}["']?\\s*(#.*)?$`);
  const lines = raw.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const i = lines.findIndex((l) => head.test(l));
  if (i < 0) return null;
  const indent = (head.exec(lines[i] ?? "")?.[1] ?? "").length;
  let last = i;
  for (let j = i + 1; j < lines.length; j++) {
    const next = lines[j] ?? "";
    if (next.trim() === "") continue;
    if (next.length - next.trimStart().length <= indent) break;
    last = j;
  }
  const start = starts[i] ?? 0;
  const end = (starts[last] ?? 0) + (lines[last] ?? "").length;
  return { line: i, start, end, text: raw.slice(start, end) };
}
