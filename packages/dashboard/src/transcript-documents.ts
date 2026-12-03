import type { TranscriptEntry } from "./api";
import { markdownSearchText } from "./markdown-content";
import type { FindDocument } from "./page-find-index";
import { formatDateTime } from "./time";

export function transcriptDocuments(entries: TranscriptEntry[]): FindDocument[] {
  return entries.flatMap((entry, index) => {
    const time = { key: `${index}:time`, text: formatDateTime(entry.ts) };
    if (entry.kind === "text") return [time, { key: `${index}:text`, text: entry.text, project: markdownSearchText }];
    if (entry.kind !== "tool") return [time, { key: `${index}:text`, text: entry.text }];
    const { name, summary, input, output } = entry;
    const documents = [time, { key: `${index}:name`, text: name }];
    for (const [field, text] of Object.entries({ summary, input, output })) {
      if (text.trim()) documents.push({ key: `${index}:${field}`, text });
    }
    return documents;
  });
}
