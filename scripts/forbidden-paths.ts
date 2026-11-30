import { analyzeHistory, formatReport, historyExitCode, readHistory } from "./forbidden-paths-history.ts";
import { scanPath } from "./forbidden-paths-scan.ts";

export function checkPaths(root: string): number {
  const result = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ls-files failed: ${result.stderr.toString()}`);
  const paths = result.stdout.toString().split("\0").filter(Boolean);
  const findings = paths.flatMap(scanPath);
  for (const finding of findings) console.error(`${finding.file}: ${finding.reason}`);
  if (findings.length > 0) {
    console.error(`forbidden-paths: ${findings.length} finding(s)`);
    return 1;
  }
  console.log("forbidden-paths: tracked paths clean; no content or secret scan performed");
  return 0;
}

function main(): number {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--history" && arg !== "--strict") || (args.includes("--strict") && !args.includes("--history"))) {
    throw new Error("usage: bun scripts/forbidden-paths.ts [--history [--strict]]");
  }
  const root = new URL("..", import.meta.url).pathname;
  if (!args.includes("--history")) return checkPaths(root);
  const report = analyzeHistory(readHistory(root));
  for (const line of formatReport(report)) console.log(line);
  const code = historyExitCode(report, args.includes("--strict"));
  if (code === 0) console.log("forbidden-paths: history clean; no custom content or secret scan performed");
  else console.error("forbidden-paths: history check failed");
  return code;
}

if (import.meta.main) process.exit(main());
