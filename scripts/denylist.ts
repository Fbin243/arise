import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Finding {
  file: string;
  line: number;
  reason: string;
}

export interface Source {
  path: string;
  content: string;
}

const forbiddenPaths: { test: (path: string) => boolean; reason: string }[] = [
  { test: (p) => p === "shadows" || p.startsWith("shadows/") || p.includes("/shadows/"), reason: "shadows/ must never be tracked" },
  { test: (p) => p.startsWith("local/") || p.includes("/local/"), reason: "local/ must never be tracked" },
  { test: (p) => p.endsWith(".local.yaml"), reason: "*.local.yaml must never be tracked" },
  { test: (p) => p.startsWith(".arise/") && p !== ".arise/config.yaml", reason: "only .arise/config.yaml may be tracked" },
];

export function parsePatterns(text: string, separator: RegExp = /\n/): string[] {
  return text
    .split(separator)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p !== "" && !p.startsWith("#"));
}

export function matchLine(line: string, patterns: string[]): number[] {
  const lower = line.toLowerCase();
  const hits: number[] = [];
  patterns.forEach((p, i) => {
    if (lower.includes(p)) hits.push(i);
  });
  return hits;
}

export function scanContent(source: Source, patterns: string[]): Finding[] {
  if (source.content.includes("\0")) return [];
  const out: Finding[] = [];
  source.content.split("\n").forEach((line, i) => {
    for (const index of matchLine(line, patterns)) {
      out.push({ file: source.path, line: i + 1, reason: `denylist pattern #${index + 1}` });
    }
  });
  return out;
}

export function scanPath(path: string, patterns: string[]): Finding[] {
  const out: Finding[] = [];
  for (const rule of forbiddenPaths) {
    if (rule.test(path)) out.push({ file: path, line: 0, reason: rule.reason });
  }
  for (const index of matchLine(path, patterns)) out.push({ file: path, line: 0, reason: `path matches denylist pattern #${index + 1}` });
  return out;
}

export function scan(paths: string[], sources: Source[], patterns: string[]): Finding[] {
  const out = paths.flatMap((p) => scanPath(p, patterns));
  if (patterns.length === 0) return out;
  return out.concat(sources.flatMap((s) => scanContent(s, patterns)));
}

export function loadPatterns(env: Record<string, string | undefined>): { patterns: string[]; file: string; found: boolean } {
  const home = env.ARISE_HOME ?? join(homedir(), ".arise");
  const file = join(home, "denylist.txt");
  const found = existsSync(file);
  const fromFile = found ? parsePatterns(readFileSync(file, "utf8")) : [];
  const fromEnv = parsePatterns(env.ARISE_DENYLIST ?? "", /[\n,]/);
  return { patterns: [...new Set([...fromFile, ...fromEnv])], file, found: found || fromEnv.length > 0 };
}

function git(root: string, args: string[]): string {
  const res = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString()}`);
  return res.stdout.toString();
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l !== "");
}

function readSources(root: string, staged: boolean): Source[] {
  if (staged) {
    return lines(git(root, ["diff", "--cached", "--name-only", "--diff-filter=ACMR"])).map((path) => ({
      path,
      content: git(root, ["show", `:${path}`]),
    }));
  }
  return lines(git(root, ["ls-files"]))
    .filter((path) => existsSync(join(root, path)))
    .map((path) => ({ path, content: readFileSync(join(root, path), "utf8") }));
}

function main(): number {
  const root = new URL("..", import.meta.url).pathname;
  const staged = process.argv.includes("--staged");
  const { patterns, file, found } = loadPatterns(process.env);
  if (!found) console.log(`denylist: no ${file} and no ARISE_DENYLIST, checking forbidden paths only`);
  const paths = lines(git(root, ["ls-files"]));
  const findings = scan(paths, patterns.length > 0 ? readSources(root, staged) : [], patterns);
  for (const f of findings) console.error(`${f.file}:${f.line} ${f.reason}`);
  if (findings.length > 0) {
    console.error(`denylist: ${findings.length} finding(s)`);
    return 1;
  }
  console.log(`denylist: clean (${patterns.length} pattern(s), ${staged ? "staged" : "full tree"})`);
  return 0;
}

if (import.meta.main) process.exit(main());
