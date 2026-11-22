import { Glob } from "bun";
import { relative } from "node:path";
import { findComments, lineAt } from "./lexer.js";
import { isTestFile, isTestSupport, testsWithoutAssertion } from "./test-rules.js";

interface Violation {
  file: string;
  line: number;
  message: string;
}

const root = new URL("..", import.meta.url).pathname;

const layers: Record<string, string[]> = {
  sdk: ["core", "adapters", "builtins", "server", "cli", "dashboard", "mcp"],
  core: ["adapters", "builtins", "server", "cli", "dashboard", "mcp"],
  adapters: ["builtins", "server", "cli", "dashboard", "mcp"],
  builtins: ["core", "adapters", "server", "cli", "dashboard", "mcp"],
  server: ["cli", "dashboard", "mcp"],
  cli: ["server", "adapters", "builtins", "dashboard", "mcp", "core", "sdk"],
  mcp: ["core", "server", "adapters", "builtins", "dashboard", "sdk"],
  client: ["core", "adapters", "builtins", "server", "cli", "dashboard", "mcp"],
};

const allowedImports: Record<string, string[]> = {
  cli: ["@arise/server/main"],
  client: ["@arise/server/api"],
};

const coreDomainWords =
  /\b(pull[- ]request|open-?pr|openPr|vcs|merge-policy|merge policy|github|gitlab|ci-fixer|code-quest|implementer|planner|reviewer|researcher|bellion|jima|igris|tusk|beru|telegram)\b/i;

const storeDir = "packages/core/src/store/";
const sqlAccess = /\b(?:db|raw|sqlite)\.prepare\(/g;
const castNever = /\bas never\b/g;
const controlWrite =
  /\bfacts\.(?:set|remove)\(\s*(?:[^,()"'`]+,\s*)?(["'`])(?:(?:pause|hint|rerun)\1|(?:retry|resume|quota|loops|wait|session|remind|alert)\.)/g;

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

function checkCoreDomain(file: string, src: string): Violation[] {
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

function checkFile(file: string, src: string): Violation[] {
  const out: Violation[] = [];
  for (const comment of findComments(src)) {
    const message = comment.text.includes("biome-ignore") ? "biome-ignore is not allowed" : "comments are not allowed";
    out.push({ file, line: comment.line, message });
  }
  const lower = src.toLowerCase();
  const hit = lower.indexOf(consumerProject);
  if (hit >= 0) out.push({ file, line: lineAt(src, hit), message: "never reference a consumer project" });
  const lines = src.split("\n").filter((l) => l.trim() !== "").length;
  if (lines > maxLines) out.push({ file, line: 1, message: `file has ${lines} non-blank lines (max ${maxLines})` });
  if (isTestFile(file)) {
    for (const line of testsWithoutAssertion(src)) out.push({ file, line, message: "test has no expect" });
  }
  out.push(...checkStore(file, src));
  const pkg = /^packages\/([^/]+)\/src\//.exec(file)?.[1];
  if (pkg !== undefined) out.push(...checkLayering(pkg, src, file));
  if (pkg === "core") out.push(...checkCoreDomain(file, src));
  if (pkg === "builtins" && !/\.test\.ts$/.test(file)) out.push(...checkBuiltin(file, src));
  return out;
}

async function main(): Promise<number> {
  const patterns = ["packages/*/src/**/*.ts", "packages/*/src/**/*.tsx", "packages/*/*.ts", "tests/**/*.ts", "scripts/**/*.ts"];
  const violations: Violation[] = [];
  for (const pattern of patterns) {
    for await (const path of new Glob(pattern).scan({ cwd: root })) {
      if (path.includes("node_modules") || path.endsWith(".snapshot.d.ts")) continue;
      const file = relative(root, `${root}${path}`);
      const src = await Bun.file(`${root}${path}`).text();
      violations.push(...checkFile(file, src));
    }
  }
  for (const v of violations) console.error(`${v.file}:${v.line} ${v.message}`);
  if (violations.length > 0) console.error(`${violations.length} rule violation(s)`);
  return violations.length > 0 ? 1 : 0;
}

process.exit(await main());
