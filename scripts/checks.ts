import { findComments, lineAt } from "./lexer.js";
import { gitSymbolHits } from "./git-symbols.js";
import { isPackageSource, pkgOf } from "./paths.js";
import { findRustComments } from "./rust-lexer.js";
import { isTestFile, isTestSupport, testsWithoutAssertion } from "./test-rules.js";

export interface Violation {
  file: string;
  line: number;
  message: string;
}

const layers: Record<string, string[]> = {
  sdk: ["core", "adapters", "builtins", "server", "cli", "dashboard", "mcp", "desktop"],
  core: ["adapters", "builtins", "server", "cli", "dashboard", "mcp", "desktop"],
  adapters: ["builtins", "server", "cli", "dashboard", "mcp", "desktop"],
  builtins: ["core", "adapters", "server", "cli", "dashboard", "mcp", "desktop"],
  server: ["cli", "dashboard", "mcp", "desktop"],
  cli: ["server", "adapters", "builtins", "dashboard", "mcp", "core", "sdk", "desktop"],
  mcp: ["core", "server", "adapters", "builtins", "dashboard", "sdk", "desktop"],
  client: ["core", "adapters", "builtins", "server", "cli", "dashboard", "mcp", "desktop"],
  desktop: ["sdk", "core", "adapters", "builtins", "client", "server", "cli", "dashboard", "mcp"],
};

const allowedImports: Record<string, string[]> = {
  cli: ["@arise/server/main"],
  client: ["@arise/server/api"],
};

const coreDomainWords =
  /\b(pull[- ]request|open-?pr|openPr|vcs|merge-policy|merge policy|github|gitlab|ci-fixer|code-quest|implementer|planner|reviewer|researcher|telegram)\b/i;

const storeDir = "packages/core/src/store/";
const sqlAccess = /\b(?:db|raw|sqlite)\.prepare\(/g;
const castNever = /\bas never\b/g;
const castUnknown = /\bas unknown as\b/g;
const catchSwallow = /\.catch\(\s*\(\)\s*=>\s*(?:undefined|null|void\s+0|\{\s*\})\s*\)|catch\s*(?:\(\s*\w*\s*\))?\s*\{\s*\}/g;
const voidParam =
  /\(\s*(\w+)\s*(?::[^)]*)?\)\s*=>\s*(?:\{\s*void\s+\1\s*;?\s*\}|void\s+\1\b)|function\s+\w+\s*\(\s*(\w+)\s*(?::[^)]*)?\)\s*(?::[^{]+)?\{\s*void\s+\2\s*;?\s*\}/g;
const controlWrite =
  /\bfacts\.(?:set|remove)\(\s*(?:[^,()"'`]+,\s*)?(["'`])(?:(?:pause|hint|rerun)\1|(?:retry|resume|quota|loops|wait|session|remind|alert)\.)/g;

const rawSpawn = /\bBun\.(?:spawn(?:Sync)?|\$)|["'](?:node:)?child_process["']|["']execa["']/g;
const spawnHelpers = new Set([
  "packages/sdk/src/managed-process.ts",
  "packages/sdk/src/process-supervisor.ts",
  "packages/sdk/src/process-query.ts",
]);

const fsmDir = "packages/core/src/fsm/";
const fsmWrite = /\bstepState\.(?:setCounter|clearCounters|clearAllCounters|setPause|clearPause|setRerun|setState|bumpLoop)\(/g;

const consumerProject = ["fbin", "playground"].join("-");
const maxLines = 500;
const importPattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](@arise\/[^"']+)["']/g;

function checkLayering(pkg: string, src: string, file: string): Violation[] {
  const forbidden = layers[pkg];
  if (forbidden === undefined) return [];
  const allowed = allowedImports[pkg] ?? [];
  const out: Violation[] = [];
  for (const match of src.matchAll(importPattern)) {
    const spec = match[1] ?? "";
    if (allowed.includes(spec)) continue;
    const target = spec.slice("@arise/".length).split("/")[0] ?? "";
    if (forbidden.includes(target)) {
      out.push({ file, line: lineAt(src, match.index), message: `${pkg} must not depend on ${target}` });
    }
  }
  return out;
}

const importFrom = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

function checkBuiltin(file: string, src: string): Violation[] {
  const out: Violation[] = [];
  for (const match of src.matchAll(importFrom)) {
    const spec = match[1] ?? "";
    if (spec.startsWith(".")) continue;
    if (spec.startsWith("@arise/") && spec !== "@arise/sdk" && spec !== "@arise/client")
      out.push({ file, line: lineAt(src, match.index), message: `builtins may import only @arise/sdk and @arise/client, not ${spec}` });
  }
  return out;
}

function checkDomain(file: string, src: string): Violation[] {
  if (/\.test\.ts$/.test(file)) return [];
  const out: Violation[] = [];
  const hit = coreDomainWords.exec(src.replaceAll("DEFAULT 'code-quest'", "DEFAULT ''"));
  if (hit !== null) out.push({ file, line: lineAt(src, hit.index), message: `domain word "${hit[0]}" does not belong in core` });
  return out;
}

function matchesOf(file: string, src: string, pattern: RegExp, message: string): Violation[] {
  return [...src.matchAll(pattern)].map((m) => ({ file, line: lineAt(src, m.index), message }));
}

function checkStore(file: string, src: string): Violation[] {
  if (file.startsWith("scripts/")) return [];
  if (file.startsWith(storeDir)) return matchesOf(file, src, castNever, "`as never` is not allowed in the store");
  const fsmOnly =
    file.startsWith(fsmDir) || isTestFile(file) || isTestSupport(file)
      ? []
      : matchesOf(file, src, fsmWrite, "only the fsm writes step control state");
  return [
    ...fsmOnly,
    ...matchesOf(file, src, sqlAccess, `SQL belongs in ${storeDir}`),
    ...matchesOf(file, src, controlWrite, "control state belongs in step_state, not in quest_facts"),
  ];
}

function checkSource(file: string, src: string): Violation[] {
  if (!isPackageSource(file)) return [];
  const pkg = pkgOf(file);
  const out = [
    ...matchesOf(file, src, castUnknown, "`as unknown as` is not allowed; narrow the value instead"),
    ...matchesOf(file, src, catchSwallow, "do not swallow a rejection or exception; handle or report it"),
    ...matchesOf(file, src, voidParam, "do not discard a reported error with `void`; handle or report it"),
  ];
  if (!file.startsWith(storeDir)) out.push(...matchesOf(file, src, castNever, "`as never` is not allowed"));
  if (!spawnHelpers.has(file))
    out.push(...matchesOf(file, src, rawSpawn, "spawn child processes through the @arise/sdk managed process helpers"));
  if (pkg === "core" || pkg === "sdk") {
    for (const hit of gitSymbolHits(file, src)) {
      out.push({ file, line: hit.line, message: `git term "${hit.term}" does not belong in ${pkg}` });
    }
  }
  return out;
}

export function nonBlankLines(src: string): number {
  return src.split("\n").filter((l) => l.trim() !== "").length;
}

function checkRustFile(file: string, src: string): Violation[] {
  const out: Violation[] = findRustComments(src).map((c) => ({ file, line: c.line, message: "comments are not allowed" }));
  const hit = src.toLowerCase().indexOf(consumerProject);
  if (hit >= 0) out.push({ file, line: lineAt(src, hit), message: "never reference a consumer project" });
  const lines = nonBlankLines(src);
  if (lines > maxLines) out.push({ file, line: 1, message: `file has ${lines} non-blank lines (max ${maxLines})` });
  return out;
}

export function checkFile(file: string, src: string): Violation[] {
  if (file.endsWith(".rs")) return checkRustFile(file, src);
  const out: Violation[] = [];
  for (const comment of findComments(src)) {
    const message = comment.text.includes("biome-ignore") ? "biome-ignore is not allowed" : "comments are not allowed";
    out.push({ file, line: comment.line, message });
  }
  const hit = src.toLowerCase().indexOf(consumerProject);
  if (hit >= 0) out.push({ file, line: lineAt(src, hit), message: "never reference a consumer project" });
  const lines = nonBlankLines(src);
  if (lines > maxLines) out.push({ file, line: 1, message: `file has ${lines} non-blank lines (max ${maxLines})` });
  if (isTestFile(file)) {
    for (const line of testsWithoutAssertion(src)) out.push({ file, line, message: "test has no expect" });
  }
  out.push(...checkStore(file, src), ...checkSource(file, src));
  const pkg = /^packages\/([^/]+)\/src\//.exec(file)?.[1];
  if (pkg !== undefined) out.push(...checkLayering(pkg, src, file));
  if (pkg === "core") out.push(...checkDomain(file, src));
  if (pkg === "builtins" && !/\.test\.ts$/.test(file)) out.push(...checkBuiltin(file, src));
  return out;
}
