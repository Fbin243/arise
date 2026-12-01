import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export interface AgentSkillAsset {
  name: string;
  files: Record<string, string>;
}

export interface AgentSkillReadOptions {
  root?: string;
  files?: Record<string, string>;
}

const PREFIX = "defaults/agent-skills/";
const MAX_FILES = 500;
const MAX_BYTES = 2 * 1024 * 1024;
let embeddedFiles: Record<string, string> | undefined;

export function registerAgentSkillFiles(files?: Record<string, string>): void {
  embeddedFiles = files === undefined ? undefined : Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith(PREFIX)));
}

function assetPath(path: string): { name: string; file: string } {
  const parts = path.split("/");
  const name = parts.shift() ?? "";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || parts.length === 0 || parts.length > 8) {
    throw new Error("Invalid bundled skill path");
  }
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\"))) {
    throw new Error("Invalid bundled skill file");
  }
  return { name, file: parts.join("/") };
}

async function sourceFiles(root: string, prefix = ""): Promise<Record<string, string>> {
  if ((await lstat(root)).isSymbolicLink()) throw new Error("Bundled skill roots must not be symlinks");
  const entries = await readdir(root, { withFileTypes: true });
  const files: Record<string, string> = {};
  if (prefix.split("/").length > 9 || entries.length > MAX_FILES) throw new Error("Bundled skill file limit exceeded");
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new Error("Bundled skills must not contain symlinks");
    const path = join(root, entry.name);
    const key = `${prefix}${entry.name}`;
    if (entry.isDirectory()) Object.assign(files, await sourceFiles(path, `${key}/`));
    else if (entry.isFile()) files[key] = path;
    else throw new Error("Bundled skills must contain regular files");
    if (Object.keys(files).length > MAX_FILES) throw new Error("Bundled skill file limit exceeded");
  }
  return files;
}

async function readBundle(files: Record<string, string>): Promise<AgentSkillAsset[]> {
  const skills = new Map<string, AgentSkillAsset>();
  let total = 0;
  if (Object.keys(files).length > MAX_FILES) throw new Error("Bundled skill file limit exceeded");
  for (const [path, source] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const { name, file } = assetPath(path);
    const bytes = await readFile(source);
    total += bytes.byteLength;
    if (bytes.byteLength > 128 * 1024 || total > MAX_BYTES) throw new Error("Bundled skill size limit exceeded");
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const skill = skills.get(name) ?? { name, files: {} };
    skill.files[file] = content;
    skills.set(name, skill);
  }
  for (const skill of skills.values()) {
    if (skill.files["SKILL.md"] === undefined) throw new Error("Bundled skill is missing SKILL.md");
  }
  return [...skills.values()];
}

export async function readAgentSkills(options: AgentSkillReadOptions = {}): Promise<AgentSkillAsset[]> {
  const registered = options.files ?? embeddedFiles;
  if (registered !== undefined) {
    const files = Object.fromEntries(
      Object.entries(registered)
        .filter(([name]) => name.startsWith(PREFIX))
        .map(([name, path]) => [name.slice(PREFIX.length), path]),
    );
    return readBundle(files);
  }
  if (Bun.main.startsWith("/$bunfs")) throw new Error("This binary does not include external agent skills");
  return readBundle(await sourceFiles(options.root ?? resolve(import.meta.dir, "../../../defaults/agent-skills")));
}
