import { Glob } from "bun";
import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { main } from "../packages/cli/src/main.js";
import { AriseApi } from "../packages/cli/src/api.js";
import { questDispatchCommands } from "../packages/cli/src/quest-surface-command.js";
import { normalizeArguments } from "../packages/cli/src/arguments.js";
import { type CommandTree, type Invocation, type Problem, checkDocument, extractInvocations } from "./docs-commands.js";

interface CommandSchema {
  children: Record<string, CommandSchema>;
  flags: Set<string>;
}

export interface AgentDocumentOptions {
  command?: unknown;
  mcpNames?: ReadonlySet<string>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function resolveValue(value: unknown): Promise<unknown> {
  return typeof value === "function" ? resolveValue(await value()) : await value;
}

function aliasFlags(alias: unknown): string[] {
  const aliases: unknown[] = Array.isArray(alias) ? alias : [alias];
  return aliases.flatMap((name) => (typeof name === "string" ? [`${name.length === 1 ? "-" : "--"}${name}`] : []));
}

function argumentFlags(args: unknown): Set<string> {
  const flags = new Set<string>();
  if (!record(args)) return flags;
  for (const [name, definition] of Object.entries(args)) {
    if (!record(definition) || definition["type"] === "positional") continue;
    flags.add(`--${name}`);
    if (definition["type"] === "boolean") flags.add(`--no-${name}`);
    for (const alias of aliasFlags(definition["alias"])) flags.add(alias);
  }
  return flags;
}

async function schemaOf(command: unknown): Promise<CommandSchema> {
  const definition = await resolveValue(command);
  if (!record(definition)) return { children: {}, flags: new Set() };
  const args = await resolveValue(definition["args"]);
  const subs = await resolveValue(definition["subCommands"]);
  const entries = record(subs) ? Object.entries(subs) : [];
  const children = await Promise.all(entries.map(async ([name, sub]) => [name, await schemaOf(sub)] as const));
  return { children: Object.fromEntries(children), flags: argumentFlags(args) };
}

async function mainSchema(): Promise<CommandSchema> {
  const schema = await schemaOf(main);
  const quest = schema.children["quest"];
  if (quest === undefined) throw new Error("Missing quest dispatcher");
  const commands = questDispatchCommands(new AriseApi({ baseUrl: "http://127.0.0.1:7777" }));
  for (const [name, command] of Object.entries(commands)) quest.children[name] = await schemaOf(command);
  return schema;
}

function namesOf(schema: CommandSchema): CommandTree {
  return Object.fromEntries(Object.entries(schema.children).map(([name, child]) => [name, namesOf(child)]));
}

function globalFlag(word: string): boolean {
  if (word === "--help" || word === "-h") return true;
  try {
    return normalizeArguments([word]).args.length === 0;
  } catch {
    return false;
  }
}

function protectArguments(markdown: string): string {
  return markdown.replace(/"(?:\\.|[^"\n])*"|'[^'\n]*'|<[^>\n]*>/g, (argument) => argument.replace(/\s(?:\|\||\||&&|;|#|>|<<)\s/g, " _ "));
}

function flagProblems(schema: CommandSchema, invocation: Invocation): Problem[] {
  let node = schema;
  const problems: Problem[] = [];
  const words = invocation.words.join(" ").match(/"(?:\\.|[^"])*"|'[^']*'|<[^>]*>|[^\s]+/g) ?? [];
  for (const word of words) {
    if (word === "--") break;
    const child = node.children[word];
    if (child !== undefined) node = child;
    if (!/^--?[\w]/.test(word)) continue;
    const flag = word.split("=")[0] ?? word;
    if (!globalFlag(word) && !node.flags.has(flag)) {
      problems.push({ ...invocation, command: `arise ${invocation.words.join(" ")}`, message: `unknown flag "${flag}"` });
    }
  }
  return problems;
}

function prose(markdown: string): string {
  let marker = "";
  return markdown
    .split("\n")
    .map((line) => {
      const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence !== undefined) {
        if (marker === "") marker = fence[0] ?? "";
        else if (fence.startsWith(marker)) marker = "";
        return "";
      }
      return marker === "" ? line : "";
    })
    .join("\n");
}

function anchors(markdown: string): Set<string> {
  const found = new Set<string>();
  const counts = new Map<string, number>();
  const lines = prose(markdown).split("\n");
  lines.forEach((line, index) => {
    const heading = /^\s{0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(line)?.[1];
    const setext = /^\s{0,3}(?:=+|-+)\s*$/.test(lines[index + 1] ?? "") ? line.trim() : undefined;
    const title = heading ?? setext;
    if (title === undefined || title === "") return;
    const slug = title
      .replace(/<[^>]*>/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, "")
      .replace(/\s/g, "-");
    const count = counts.get(slug) ?? 0;
    found.add(count === 0 ? slug : `${slug}-${count}`);
    counts.set(slug, count + 1);
  });
  for (const match of prose(markdown).matchAll(/<(?:a|[a-z][\w-]*)\b[^>]*\b(?:id|name)=["']([^"']+)["']/gi)) {
    if (match[1] !== undefined) found.add(match[1]);
  }
  return found;
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

interface LocalLink {
  target: string;
  line: number;
}

function links(markdown: string): LocalLink[] {
  const text = prose(markdown);
  const definitions = new Map<string, string>();
  const lines = text.split("\n");
  for (const line of lines) {
    const match = /^\s{0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+["'(].*)?$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) definitions.set(match[1].toLowerCase(), match[2]);
  }
  return lines.flatMap((line, index) => {
    const found: LocalLink[] = [];
    for (const match of line.matchAll(/!?\[([^\]]*)\](?:\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^"']*["'])?\s*\)|\[([^\]]*)\])/g)) {
      const label = (match[3] || match[1] || "").toLowerCase();
      const target = match[2]?.replace(/^<|>$/g, "") ?? definitions.get(label);
      found.push({ target: target ?? `missing-reference:${label}`, line: index + 1 });
    }
    return found;
  });
}

async function linkProblem(root: string, file: string, link: LocalLink): Promise<string | undefined> {
  if (link.target.startsWith("missing-reference:")) return `undefined link reference "${link.target.slice(18)}"`;
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(link.target)) return undefined;
  const boundary = file.startsWith("defaults/agent-skills/") ? join(root, ...file.split("/").slice(0, 3)) : root;
  try {
    const [path = "", fragment] = link.target.split("#");
    const target = path === "" ? join(root, file) : resolve(dirname(join(root, file)), decodeURIComponent(path));
    if (!inside(boundary, target)) return `local link escapes ${relative(root, boundary) || "repository"}: ${link.target}`;
    const actual = await realpath(target);
    if (!inside(await realpath(boundary), actual)) return `local link escapes through a symlink: ${link.target}`;
    if (!(await stat(actual)).isFile()) return `local link is not a file: ${link.target}`;
    if (fragment !== undefined && fragment !== "" && !anchors(await Bun.file(actual).text()).has(decodeURIComponent(fragment))) {
      return `missing local anchor: ${link.target}`;
    }
  } catch (error) {
    return `unreadable local link "${link.target}": ${error instanceof Error ? error.message : String(error)}`;
  }
  return undefined;
}

function frontmatterProblems(file: string, markdown: string): Problem[] {
  if (!file.endsWith("/SKILL.md")) return [];
  const problem = (message: string): Problem => ({ file, line: 1, command: "skill frontmatter", message });
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (match?.[1] === undefined) return [problem("missing YAML frontmatter")];
  try {
    const parsed: unknown = Bun.YAML.parse(match[1]);
    if (!record(parsed)) return [problem("frontmatter must be a mapping")];
    const name = parsed["name"];
    const description = parsed["description"];
    const expected = file.split("/").at(-2);
    const errors: Problem[] = [];
    if (typeof name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name !== expected || name.length > 64) {
      errors.push(problem("skill name must match its folder and use lowercase hyphenated identifiers (max 64)"));
    }
    if (typeof description !== "string" || description.trim() === "" || description.length > 1024) {
      errors.push(problem("skill description must be nonempty text (max 1024)"));
    }
    return errors;
  } catch (error) {
    return [problem(`invalid YAML frontmatter: ${error instanceof Error ? error.message : String(error)}`)];
  }
}

function loopNames(source: string): string[] {
  const names: string[] = [];
  const pattern =
    /for\s*\(const\s+(\w+)\s+of\s+\[([^\]]+)\](?:\s+as\s+const)?\)\s*\{\s*register\(\s*\w+\s*,\s*\{\s*name(?::\s*`([^`]+)`|(?=\s*[,}]))/g;
  for (const match of source.matchAll(pattern)) {
    const variable = match[1] ?? "";
    for (const label of (match[2] ?? "").matchAll(/["']([^"']+)["']/g)) {
      const value = label[1] ?? "";
      const name = match[3]?.replace(`\${${variable}}`, value) ?? value;
      if (/^arise_[a-z0-9_]+$/.test(name)) names.push(name);
    }
  }
  return names;
}

async function registeredNames(root: string): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  for await (const file of new Glob("packages/mcp/src/*.ts").scan({ cwd: root })) {
    if (file.endsWith(".test.ts")) continue;
    const source = await Bun.file(join(root, file)).text();
    for (const match of source.matchAll(/\bregister\(\s*\w+\s*,\s*\{\s*name:\s*["'](arise_[a-z0-9_]+)["']/g)) {
      if (match[1] !== undefined) names.add(match[1]);
    }
    for (const name of loopNames(source)) names.add(name);
  }
  return names;
}

function mcpProblems(file: string, markdown: string, names: ReadonlySet<string>): Problem[] {
  return markdown.split("\n").flatMap((line, index) => {
    const problems: Problem[] = [];
    for (const match of line.matchAll(/\barise_[a-z0-9_]+(?:\/[a-z0-9_]+)*/g)) {
      const parts = match[0].split("/");
      const first = parts.shift() ?? "";
      const prefix = first.slice(0, first.lastIndexOf("_") + 1);
      for (const name of [first, ...parts.map((suffix) => `${prefix}${suffix}`)]) {
        if (!names.has(name)) problems.push({ file, line: index + 1, command: name, message: "unknown MCP registration name" });
      }
    }
    return problems;
  });
}

async function documentProblems(root: string, file: string, schema: CommandSchema, names: ReadonlySet<string>): Promise<Problem[]> {
  const markdown = await Bun.file(join(root, file)).text();
  const commands = protectArguments(markdown);
  const problems = [
    ...checkDocument(namesOf(schema), file, commands),
    ...frontmatterProblems(file, markdown),
    ...mcpProblems(file, markdown, names),
  ];
  for (const invocation of extractInvocations(file, commands)) problems.push(...flagProblems(schema, invocation));
  for (const link of links(markdown)) {
    const message = await linkProblem(root, file, link);
    if (message !== undefined) problems.push({ file, line: link.line, command: link.target, message });
  }
  return problems;
}

export async function checkAgentDocuments(root: string, options: AgentDocumentOptions = {}): Promise<Problem[]> {
  const schema = options.command === undefined ? await mainSchema() : await schemaOf(options.command);
  const names = options.mcpNames ?? (await registeredNames(root));
  const files = ["docs/agent-setup.md"];
  const skills = new Set<string>();
  for await (const file of new Glob("defaults/agent-skills/**/*").scan({ cwd: root, onlyFiles: true })) {
    const skill = file.split("/")[2];
    if (skill !== undefined) skills.add(skill);
    if (file.endsWith(".md")) files.push(file);
  }
  const problems: Problem[] = [];
  for (const skill of skills) {
    const file = `defaults/agent-skills/${skill}/SKILL.md`;
    if (!files.includes(file)) problems.push({ file, line: 1, command: "skill frontmatter", message: "missing SKILL.md" });
  }
  for (const file of files.sort()) {
    if (!(await Bun.file(join(root, file)).exists())) {
      problems.push({ file, line: 1, command: "document", message: "missing document" });
      continue;
    }
    problems.push(...(await documentProblems(root, file, schema, names)));
  }
  return problems;
}
