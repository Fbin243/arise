import { Glob } from "bun";
import { relative } from "node:path";
import { main } from "../packages/cli/src/main.js";
import { type CommandTree, type Problem, checkDocument } from "./docs-commands.js";
import { checkAgentDocuments } from "./agent-docs.js";

const root = new URL("..", import.meta.url).pathname;
const patterns = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "docs/**/*.md", "packages/*/README.md", "defaults/agent-skills/**/*.md"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function resolveValue(value: unknown): Promise<unknown> {
  return typeof value === "function" ? resolveValue(await value()) : await value;
}

export async function commandTree(command: unknown): Promise<CommandTree> {
  const resolved = await resolveValue(command);
  const subs = isRecord(resolved) ? await resolveValue(resolved["subCommands"]) : undefined;
  if (!isRecord(subs)) return {};
  const entries = await Promise.all(Object.entries(subs).map(async ([name, sub]) => [name, await commandTree(sub)] as const));
  return Object.fromEntries(entries);
}

async function documents(): Promise<string[]> {
  const files: string[] = [];
  for (const pattern of patterns) {
    for await (const path of new Glob(pattern).scan({ cwd: root })) {
      if (!path.includes("node_modules")) files.push(relative(root, `${root}${path}`));
    }
  }
  return files.sort();
}

export async function findProblems(): Promise<{ files: string[]; problems: Problem[] }> {
  const tree = await commandTree(main);
  const problems: Problem[] = [];
  const files = await documents();
  for (const file of files) problems.push(...checkDocument(tree, file, await Bun.file(`${root}${file}`).text()));
  problems.push(...(await checkAgentDocuments(root)));
  return { files, problems };
}

async function run(): Promise<number> {
  const { files, problems } = await findProblems();
  for (const p of problems) console.error(`${p.file}:${p.line} ${p.command}: ${p.message}`);
  console.log(`docs:check: ${String(files.length)} files, ${String(problems.length)} problem(s)`);
  return problems.length > 0 ? 1 : 0;
}

if (import.meta.main) process.exit(await run());
