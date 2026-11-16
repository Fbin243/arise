function splitLong(line: string, size: number): string[] {
  const parts: string[] = [];
  for (let at = 0; at < line.length; at += size) parts.push(line.slice(at, at + size));
  return parts;
}

export function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let length = 0;
  let fenced = false;
  const flush = () => {
    if (current.length === 0) return;
    chunks.push(fenced ? [...current, "```"].join("\n") : current.join("\n"));
    current = fenced ? ["```"] : [];
    length = current.join("\n").length;
  };
  for (const raw of text.split("\n")) {
    for (const line of splitLong(raw, size - 8)) {
      if (length + line.length + 1 > size - 8) flush();
      current.push(line);
      length += line.length + 1;
      if (line.startsWith("```")) fenced = !fenced;
    }
  }
  if (current.length > 0) chunks.push(current.join("\n"));
  return chunks.length === 0 ? [""] : chunks;
}
