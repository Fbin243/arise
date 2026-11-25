import { Glob } from "bun";
import { relative } from "node:path";
import { type Violation, checkFile } from "./checks.js";
import { type TestExempt, missingTests } from "./test-rules.js";

const root = new URL("..", import.meta.url).pathname;
const patterns = ["packages/*/src/**/*.ts", "packages/*/src/**/*.tsx", "packages/*/*.ts", "tests/**/*.ts", "scripts/**/*.ts"];
const rustPatterns = ["packages/*/src-tauri/src/**/*.rs", "packages/*/src-tauri/tests/**/*.rs", "packages/*/src-tauri/build.rs"];

async function main(): Promise<number> {
  const violations: Violation[] = [];
  const files: string[] = [];
  for (const pattern of patterns) {
    for await (const path of new Glob(pattern).scan({ cwd: root })) {
      if (path.includes("node_modules") || path.endsWith(".snapshot.d.ts")) continue;
      const file = relative(root, `${root}${path}`);
      files.push(file);
      violations.push(...checkFile(file, await Bun.file(`${root}${path}`).text()));
    }
  }
  for (const pattern of rustPatterns) {
    for await (const path of new Glob(pattern).scan({ cwd: root })) {
      violations.push(...checkFile(path, await Bun.file(`${root}${path}`).text()));
    }
  }
  const exempt: TestExempt = await Bun.file(`${root}scripts/test-exempt.json`).json();
  for (const file of missingTests(files, exempt)) violations.push({ file, line: 1, message: "source file has no sibling test" });
  for (const v of violations) console.error(`${v.file}:${v.line} ${v.message}`);
  if (violations.length > 0) console.error(`${violations.length} rule violation(s)`);
  return violations.length > 0 ? 1 : 0;
}

process.exit(await main());
