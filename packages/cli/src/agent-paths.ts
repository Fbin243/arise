import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface AgentRoots {
  user: string;
  project: string;
  source: string | undefined;
}

function within(root: string, path: string): boolean {
  const part = relative(resolve(root), resolve(path));
  return part === "" || (!part.startsWith(`..${sep}`) && part !== ".." && !isAbsolute(part));
}

async function exists(path: string): Promise<boolean> {
  try {
    const entry = await lstat(path);
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not allowed: ${path}`);
    if (entry.isFile() && entry.nlink > 1) throw new Error(`Hard-linked files are not allowed: ${path}`);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

export async function safeAgentPath(path: string, root: string): Promise<string> {
  if (!isAbsolute(path) || path.split(/[\\/]/u).includes("..")) throw new Error("An absolute path without traversal is required");
  const target = resolve(path);
  if (!within(root, target)) throw new Error("Destination must remain inside the selected scope root");
  const pieces = target.split(sep).filter(Boolean);
  let current: string = sep;
  for (const piece of pieces) {
    current = resolve(current, piece);
    if (await exists(current)) {
      const actual = await realpath(current);
      if (actual !== current) throw new Error(`Noncanonical destination: ${current}`);
    }
  }
  return target;
}

async function isMarkerFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return false;
    throw error;
  }
}

async function isAriseCheckout(directory: string): Promise<boolean> {
  if (!(await isMarkerFile(join(directory, "packages/cli/src/main.ts")))) return false;
  const manifest = join(directory, "package.json");
  if (!(await isMarkerFile(manifest))) return false;
  try {
    const metadata: unknown = JSON.parse(await readFile(manifest, "utf8"));
    return typeof metadata === "object" && metadata !== null && "name" in metadata && metadata.name === "arise-monorepo";
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

export async function isAgentSourcePath(path: string, source: AgentRoots["source"]): Promise<boolean> {
  if (source !== undefined && within(source, path)) return true;
  let directory = path;
  for (;;) {
    if (await isAriseCheckout(directory)) return true;
    const parent = dirname(directory);
    if (parent === directory) return false;
    directory = parent;
  }
}

export async function agentDestination(input: { dest?: string; scope: string; roots: AgentRoots }): Promise<string> {
  if (input.scope !== "user" && input.scope !== "project") throw new Error("Explicit --scope user|project is required");
  if (!input.dest) throw new Error("No client version verified: supply --dest for a manual skill export");
  const root = input.roots[input.scope];
  const destination = await safeAgentPath(input.dest, root);
  if (await isAgentSourcePath(destination, input.roots.source)) throw new Error("Source-tree destinations are forbidden");
  if (destination === resolve(root)) throw new Error("Destination must be a dedicated directory below the scope root");
  return destination;
}
