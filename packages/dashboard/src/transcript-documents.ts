import type { TranscriptEntry } from "./api";
import type { FindDocument } from "./page-find-index";
import { formatDateTime } from "./time";

export function transcriptDocuments(entries: TranscriptEntry[]): FindDocument[] {
  return entries.flatMap((entry, index) => {
    if (entry.kind === "reasoning") return [];
    const fields = entry.kind === "tool"
      ? { time: formatDateTime(entry.ts), name: entry.name, summary: entry.summary || "Processing ...", input: entry.input.trim() ? entry.input : "Processing ...", output: entry.output.trim() ? entry.output : "Processing ..." }
      : { time: formatDateTime(entry.ts), text: entry.text };
    return Object.entries(fields).map(([field, text]) => ({ key: `${index}:${field}`, text }));
  });
}
