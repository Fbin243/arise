import { stringify } from "yaml";

export type LogBlockKind = "json" | "code" | "shell" | "diff" | "text";

export interface LogBlock {
  kind: LogBlockKind;
  language: string;
  label: string;
  text: string;
}

const extensions: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  go: "go",
  java: "java",
  kt: "kotlin",
  py: "python",
  rs: "rust",
  rb: "ruby",
  php: "php",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  yml: "yaml",
  yaml: "yaml",
  toml: "ini",
  ini: "ini",
  md: "markdown",
  sql: "sql",
  xml: "xml",
  html: "xml",
  svg: "xml",
  css: "css",
  scss: "scss",
  less: "less",
  lua: "lua",
  graphql: "graphql",
  diff: "diff",
  patch: "diff",
};

const shellTools = /^(bash|shell|sh|zsh|exec|exec_command|run_shell_command|terminal|command)$/i;
const shellKeys = new Set(["command", "cmd", "script"]);
const pathKeys = ["filePath", "file_path", "path", "file", "filename"];
const diffKeys = new Set(["patch", "diff", "patchText"]);

export function languageOfPath(path: string): string | undefined {
  const name = path.split(/[\\/]/).pop() ?? "";
  if (/^dockerfile$/i.test(name)) return "bash";
  if (/^makefile$/i.test(name)) return "makefile";
  const dot = name.lastIndexOf(".");
  if (dot < 0) return;
  return extensions[name.slice(dot + 1).toLowerCase()];
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return;
  try {
    return JSON.parse(trimmed);
  } catch {
    return;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function jsonBlock(value: unknown, label = ""): LogBlock {
  return { kind: "json", language: "json", label, text: JSON.stringify(value, null, 2) };
}

function textBlock(text: string, label = ""): LogBlock {
  return { kind: "text", language: "plaintext", label, text };
}

function looksLikeDiff(text: string): boolean {
  return /^(diff --git |--- \S|\*\*\* Begin Patch|@@ -\d)/m.test(text.trimStart().slice(0, 400)) && /^[+-]/m.test(text);
}

function pathOf(record: Record<string, unknown>): string | undefined {
  for (const key of pathKeys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

function fieldBlock(key: string, value: string, path: string | undefined): LogBlock {
  if (shellKeys.has(key)) return { kind: "shell", language: "bash", label: key, text: value };
  if (diffKeys.has(key) || looksLikeDiff(value)) return { kind: "diff", language: "diff", label: key, text: value };
  const language = path === undefined ? undefined : languageOfPath(path);
  if (language !== undefined) return { kind: "code", language, label: key, text: value };
  return textBlock(value, key);
}

function isBlockField(key: string, value: unknown, shell: boolean): value is string {
  if (typeof value !== "string") return false;
  return value.includes("\n") || (shell && shellKeys.has(key));
}

const editPairs: readonly (readonly [string, string])[] = [
  ["oldString", "newString"],
  ["old_string", "new_string"],
];

function prefixLines(text: string, mark: string): string {
  return text
    .split("\n")
    .map((line) => `${mark}${line}`)
    .join("\n");
}

function editPair(record: Record<string, unknown>): { keys: readonly [string, string]; block: LogBlock } | undefined {
  for (const keys of editPairs) {
    const before = record[keys[0]];
    const after = record[keys[1]];
    if (typeof before !== "string" || typeof after !== "string") continue;
    const parts = [before === "" ? "" : prefixLines(before, "-"), after === "" ? "" : prefixLines(after, "+")];
    return { keys, block: diffBlock(parts.filter((part) => part !== "").join("\n"), "diff") };
  }
  return undefined;
}

function recordBlocks(name: string, record: Record<string, unknown>): LogBlock[] {
  const shell = shellTools.test(name) || typeof record["command"] === "string";
  const path = pathOf(record);
  const edit = editPair(record);
  const blocks: LogBlock[] = edit === undefined ? [] : [edit.block];
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (edit?.keys.includes(key)) continue;
    if (isBlockField(key, value, shell)) blocks.push(fieldBlock(key, value, path));
    else rest[key] = value;
  }
  if (blocks.length === 0) return [jsonBlock(record)];
  return Object.keys(rest).length === 0 ? blocks : [jsonBlock(rest), ...blocks];
}

export function toolInputBlocks(name: string, input: string): LogBlock[] {
  if (input.trim() === "") return [];
  const value = parseJson(input);
  if (isRecord(value)) return recordBlocks(name, value);
  if (value !== undefined) return [jsonBlock(value)];
  if (shellTools.test(name)) return [{ kind: "shell", language: "bash", label: "", text: input }];
  return [textBlock(input)];
}

function inputPath(input: string): string | undefined {
  const value = parseJson(input);
  return isRecord(value) ? pathOf(value) : undefined;
}

export function toolOutputBlocks(name: string, input: string, output: string): LogBlock[] {
  if (output.trim() === "") return [];
  const value = parseJson(output);
  if (value !== undefined) return [jsonBlock(value)];
  if (looksLikeDiff(output)) return [{ kind: "diff", language: "diff", label: "", text: output }];
  if (shellTools.test(name)) return [textBlock(output)];
  const path = inputPath(input);
  const language = path === undefined ? undefined : languageOfPath(path);
  if (language !== undefined && /^read/i.test(name)) return [{ kind: "code", language, label: "", text: output }];
  return [textBlock(output)];
}

export function shellBlock(text: string, label = ""): LogBlock {
  return { kind: "shell", language: "bash", label, text };
}

export function yamlBlock(value: unknown, label = ""): LogBlock {
  return { kind: "code", language: "yaml", label, text: stringify(value).trimEnd() };
}

export function codeBlock(text: string, language: string, label = ""): LogBlock {
  return { kind: "code", language, label, text };
}

export function diffBlock(text: string, label = ""): LogBlock {
  return { kind: "diff", language: "diff", label, text };
}

const textCache = new Map<string, LogBlock>();

export function textFormat(text: string): LogBlock {
  const cached = textCache.get(text);
  if (cached) return cached;
  const value = parseJson(text);
  let block = textBlock(text);
  if (value !== undefined) block = jsonBlock(value);
  else if (looksLikeDiff(text)) block = diffBlock(text);
  if (textCache.size > 500) textCache.clear();
  textCache.set(text, block);
  return block;
}

export interface ToolLog {
  name: string;
  input: string;
  output: string;
}

export interface ToolBlocks {
  input: LogBlock[];
  output: LogBlock[];
}

export function blockKey(document: string, blocks: readonly LogBlock[], index: number): string {
  return blocks.length === 1 ? document : `${document}:${String(index)}`;
}

const toolCache = new WeakMap<ToolLog, ToolBlocks>();

export function toolBlocks(tool: ToolLog): ToolBlocks {
  const cached = toolCache.get(tool);
  if (cached) return cached;
  const blocks = { input: toolInputBlocks(tool.name, tool.input), output: toolOutputBlocks(tool.name, tool.input, tool.output) };
  toolCache.set(tool, blocks);
  return blocks;
}
