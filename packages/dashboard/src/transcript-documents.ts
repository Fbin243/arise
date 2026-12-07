import type { TranscriptEntry } from "./api";
import { blockKey, toolBlocks } from "./log-format";
import { markdownSearchText } from "./markdown-content";
import type { FindDocument } from "./page-find-index";
import { formatTime } from "./time";
import { backgroundResult } from "./transcript-background";

export function transcriptDocuments(entries: TranscriptEntry[]): FindDocument[] {
  return entries.flatMap((entry, index) => {
    const time = { key: `${index}:time`, text: formatTime(entry.ts) };
    if (entry.kind === "text") return [time, { key: `${index}:text`, text: entry.text, project: markdownSearchText }];
    const result = backgroundResult(entry);
    if (result) return [time, { key: `${index}:command`, text: result.command }, { key: `${index}:text`, text: result.output }];
    if (entry.kind !== "tool") return [time, { key: `${index}:text`, text: entry.text }];
    const { name, summary } = entry;
    const documents = [time, { key: `${index}:name`, text: name }];
    if (summary.trim()) documents.push({ key: `${index}:summary`, text: summary });
    const blocks = toolBlocks(entry);
    for (const [field, list] of [["input", blocks.input], ["output", blocks.output]] as const) {
      list.forEach((block, position) => documents.push({ key: blockKey(`${index}:${field}`, list, position), text: block.text }));
    }
    return documents;
  });
}
