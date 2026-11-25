import type { z } from "zod";
import { REMOVED_KEYS } from "./diagnose.js";

function unresolved(value: unknown, path: readonly PropertyKey[], exact: boolean): boolean {
  let node = value;
  for (const key of path) {
    if (typeof node === "string" && /^\s*{{[^{}]+}}\s*$/.test(node)) return true;
    if (typeof node !== "object" || node === null) return false;
    node = Reflect.get(node, key);
  }
  if (typeof node !== "string") return false;
  return exact ? /^\s*{{[^{}]+}}\s*$/.test(node) : node.includes("{{");
}

function staticIssues(issues: z.ZodIssue[], value: unknown): z.ZodIssue[] {
  return issues.flatMap((issue) => {
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({
        ...issue,
        path: [...issue.path, key],
        message: REMOVED_KEYS[key] === undefined ? issue.message : `${issue.message}; "${key}" is ${REMOVED_KEYS[key]}`,
      }));
    }
    if (issue.code === "invalid_union") {
      const alternatives = issue.errors.map((errors) =>
        staticIssues(
          errors.map((nested) => ({ ...nested, path: [...issue.path, ...nested.path] })),
          value,
        ),
      );
      return alternatives.reduce((best, alternative) => (alternative.length < best.length ? alternative : best), alternatives[0] ?? []);
    }
    if (issue.code === "custom" && issue.params?.["structural"] === true) return [issue];
    const typed = issue.code === "invalid_type" && issue.expected !== "string";
    const expected = issue.code === "custom" ? issue.params?.["expectedType"] : undefined;
    const exact = typed || (typeof expected === "string" && expected !== "string");
    return unresolved(value, issue.path, exact) ? [] : [issue];
  });
}

export function optionProblems(schema: z.ZodTypeAny | undefined, options: Record<string, unknown>, deferTemplates = false): string[] {
  if (schema === undefined) return [];
  const parsed = schema.safeParse(options);
  if (parsed.success) return [];
  const issues = deferTemplates ? staticIssues(parsed.error.issues, options) : parsed.error.issues;
  return issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}
