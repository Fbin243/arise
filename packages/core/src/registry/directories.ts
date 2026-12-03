import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { ConfigProblem } from "./yaml-source.js";

const REMOVED_DIRS: Record<string, string> = { bots: "agents", notifiers: "channels" };

export const HOME_REGISTRY_DIRECTORIES = ["watchers", "pipelines", "cron", "actions", "events"] as const;

export function isRegistryYaml(name: string): boolean {
  return /^[^.#~][^/\\]*\.ya?ml$/.test(name);
}

export function filterRegistryArtifacts(layer: { homeRegistry?: true }, kind: string): boolean {
  return layer.homeRegistry === true && HOME_REGISTRY_DIRECTORIES.some((directory) => directory === kind);
}

export function directoryProblem(path: string): ConfigProblem | undefined {
  const replacement = REMOVED_DIRS[basename(path)];
  if (replacement === undefined) return undefined;
  return { file: path, line: 1, col: 1, path: "", message: `unsupported directory, use ${replacement}/` };
}

export function unsupportedDirectories(root: string): ConfigProblem[] {
  return Object.keys(REMOVED_DIRS).flatMap((name) => {
    const path = join(root, name);
    if (!existsSync(path) || !statSync(path).isDirectory()) return [];
    const problem = directoryProblem(path);
    return problem === undefined ? [] : [problem];
  });
}
