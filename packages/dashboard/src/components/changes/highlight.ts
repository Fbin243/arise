import { languageOfPath } from "../../log-format";
import type { DiffLine, FilePatch } from "../../workdir-api";
import { HIGHLIGHT_LINES } from "../syntax-highlight";

export function languageFor(path: string, lines: number): string {
  if (lines > HIGHLIGHT_LINES) return "plaintext";
  return languageOfPath(path) ?? "plaintext";
}

export function diffDocuments(patch: FilePatch): DiffLine[][] {
  return patch.hunks.flatMap((hunk) => [
    hunk.lines.filter((line) => line.kind === "context" || line.kind === "del"),
    hunk.lines.filter((line) => line.kind === "context" || line.kind === "add"),
  ]);
}
