import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const GUIDANCE_FILES = [
  "opencode.json",
  "opencode.jsonc",
  join(".opencode", "opencode.json"),
  join(".opencode", "opencode.jsonc"),
  "AGENTS.md",
  "CLAUDE.md",
];

export function repositoryRoot(directory: string): string {
  const start = resolve(directory);
  let current = start;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return start;
    current = parent;
  }
}

export function ancestorGuidance(directory: string): string[] {
  const root = repositoryRoot(directory);
  const found: string[] = [];
  let current = dirname(root);
  let previous = root;
  while (current !== previous) {
    for (const name of GUIDANCE_FILES) {
      const path = join(current, name);
      if (existsSync(path)) found.push(path);
    }
    previous = current;
    current = dirname(current);
  }
  return found;
}

export function ancestorWarner(warn: (message: string) => void): (directory: string) => void {
  const warned = new Set<string>();
  return (directory) => {
    for (const path of ancestorGuidance(directory)) {
      if (warned.has(path)) continue;
      warned.add(path);
      warn(`OpenCode will load ${path}, which is above the repository of ${directory}, into arise agents`);
    }
  };
}
