import { HighlightStyle } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export type CodeLanguage = "yaml" | "json" | "markdown" | "text";

export interface DocumentChange {
  from: number;
  to: number;
  insert: string;
}

export function documentChange(current: string, next: string): DocumentChange | null {
  if (current === next) return null;
  const limit = Math.min(current.length, next.length);
  let start = 0;
  while (start < limit && current.charCodeAt(start) === next.charCodeAt(start)) start += 1;
  let end = 0;
  while (end < limit - start && current.charCodeAt(current.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end += 1;
  return { from: start, to: current.length - end, insert: next.slice(start, next.length - end) };
}

function importLanguage(language: CodeLanguage): Promise<Extension> {
  switch (language) {
    case "yaml":
      return import("@codemirror/lang-yaml").then((module) => module.yaml());
    case "json":
      return import("@codemirror/lang-json").then((module) => module.json());
    case "markdown":
      return import("@codemirror/lang-markdown").then((module) => module.markdown());
    case "text":
      return Promise.resolve([]);
  }
}

const languages = new Map<CodeLanguage, Promise<Extension>>();

export function languageSupport(language: CodeLanguage): Promise<Extension> {
  const cached = languages.get(language);
  if (cached) return cached;
  const loaded = importLanguage(language).catch((): Extension => []);
  languages.set(language, loaded);
  return loaded;
}

export const codeHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.bool, tags.null, tags.atom, tags.operatorKeyword, tags.typeName], color: "var(--color-accent)" },
  { tag: [tags.heading, tags.tagName, tags.className], color: "var(--color-accent-hi)", fontWeight: "600" },
  { tag: [tags.string, tags.regexp, tags.special(tags.string), tags.inserted], color: "var(--color-ok)" },
  { tag: [tags.number, tags.link, tags.url, tags.list, tags.escape], color: "var(--color-warn)" },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], color: "var(--color-prompt)" },
  { tag: [tags.variableName, tags.special(tags.variableName)], color: "var(--color-fg)" },
  { tag: [tags.comment, tags.meta, tags.processingInstruction, tags.quote], color: "var(--color-dim)", fontStyle: "italic" },
  { tag: [tags.punctuation, tags.separator, tags.bracket], color: "var(--color-code)" },
  { tag: [tags.invalid, tags.deleted], color: "var(--color-bad)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
]);

const tint = (color: string, amount: number) => `color-mix(in srgb, var(${color}) ${amount}%, transparent)`;

export const codeTheme = EditorView.theme({
  "&": { color: "var(--color-fg)", backgroundColor: "var(--color-bg)", flex: "1 1 auto", minHeight: "0", fontSize: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6", flex: "1 1 auto", minHeight: "0", overflow: "auto" },
  ".cm-content": { caretColor: "var(--color-accent)", padding: "6px 0" },
  ".cm-line": { padding: "0 12px 0 8px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-accent)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: tint("--color-accent", 28),
  },
  ".cm-gutters": { backgroundColor: "var(--color-bg-2)", color: "var(--color-dim)", border: "none", borderRight: "1px solid var(--color-line)" },
  ".cm-activeLine": { backgroundColor: tint("--color-panel-2", 70) },
  ".cm-activeLineGutter": { backgroundColor: "var(--color-panel-2)", color: "var(--color-fg)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: tint("--color-ok", 20), outline: `1px solid ${tint("--color-ok", 60)}` },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: tint("--color-bad", 20) },
  ".cm-placeholder": { color: "var(--color-dim)" },
});
