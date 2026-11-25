import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeHistory, formatReport, historyExitCode, readHistory } from "./denylist-history.ts";
import { type Source, loadPatterns, scan } from "./denylist-scan.ts";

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

function runHistory(root: string, patterns: string[], strict: boolean): number {
  const report = analyzeHistory(readHistory(root), patterns);
  for (const line of formatReport(report)) console.log(line);
  const code = historyExitCode(report, strict);
  if (code === 0) console.log(`denylist: history clean (${patterns.length} pattern(s)${strict ? ", strict" : ""})`);
  else console.error("denylist: history scan failed");
  return code;
}

function main(): number {
  const root = new URL("..", import.meta.url).pathname;
  const staged = process.argv.includes("--staged");
  const { patterns, file, found } = loadPatterns(process.env);
  if (!found) console.log(`denylist: no ${file} and no ARISE_DENYLIST, checking forbidden paths only`);
  if (process.argv.includes("--history")) return runHistory(root, patterns, process.argv.includes("--strict"));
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
