import { memo } from "react";
import { languageOfPath } from "../../log-format";
import { highlighted } from "../LogBlock";

export const HIGHLIGHT_LINES = 5000;

export function languageFor(path: string, lines: number): string {
  if (lines > HIGHLIGHT_LINES) return "plaintext";
  return languageOfPath(path) ?? "plaintext";
}

export const CodeText = memo(function CodeText({ text, language }: { text: string; language: string }) {
  return <>{highlighted(text, language)}</>;
});
