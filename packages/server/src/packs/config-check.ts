import { existsSync, readFileSync } from "node:fs";
import { type ConfigProblem, parseSource, problemAt } from "@arise/core";
import { PacksSettingsSchema } from "./discover.js";
import { isRecord } from "./entries.js";
import { PACKS_KEY } from "./settings.js";

export function isPacksKeyProblem(problem: ConfigProblem): boolean {
  return (
    /(?:^|[\\/])config\.ya?ml$/.test(problem.file) &&
    (problem.path === PACKS_KEY || problem.path.startsWith(`${PACKS_KEY}.`)) &&
    /unknown key/.test(problem.message)
  );
}

export function packsConfigProblems(file: string): ConfigProblem[] {
  if (!existsSync(file)) return [];
  const { source, problems } = parseSource(file, readFileSync(file, "utf8"));
  if (problems.length > 0 || !isRecord(source.value) || source.value[PACKS_KEY] === undefined) return [];
  const parsed = PacksSettingsSchema.safeParse(source.value[PACKS_KEY]);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) =>
    problemAt(source, [PACKS_KEY, ...issue.path.map((key) => (typeof key === "symbol" ? String(key) : key))], issue.message),
  );
}
