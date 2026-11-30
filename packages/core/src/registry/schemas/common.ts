import { z } from "zod";
import { templateIssues } from "../../exec/template-syntax.js";
import { exprProblem } from "../../expr/expr.js";

export const ARISE_KIND = "x-arise";

export const ScriptProtocolSchema = z.literal([1, 2]).meta({ description: "Script protocol version: 1 (default) or 2." });

export function expr(): z.ZodString {
  return z
    .string()
    .min(1)
    .superRefine((value, ctx) => {
      const problem = exprProblem(value);
      if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
    })
    .meta({ [ARISE_KIND]: "expr", description: "A boolean expression over fields (CEL subset): comparisons, in, &&, ||, ! and has()." });
}

export function template(): z.ZodString {
  return z
    .string()
    .superRefine((value, ctx) => {
      for (const issue of templateIssues(value)) ctx.addIssue({ code: "custom", message: issue.message });
    })
    .meta({ [ARISE_KIND]: "template", description: "Text with {{ dotted.path | fallback }} lookups only." });
}

export function eventName(): z.ZodString {
  return z
    .string()
    .min(1)
    .refine((name) => !name.startsWith("request."), "request.* events are reserved for ingress routing")
    .meta({ [ARISE_KIND]: "event", description: "An event name such as acme.order.created (not an expression)." });
}

export function pathProblem(value: string): string | undefined {
  if (/[\r\n]/.test(value)) return "a script is a path to a file, not inline code (no multi-line values)";
  if (value.startsWith("#!")) return "a script is a path to a file, not inline code (no shebang)";
  if (/[|;&`$<>]|\s{2,}/.test(value) || value !== value.trim()) return "a script is a path to a file, not a shell command";
  return undefined;
}

export function scriptPath(): z.ZodString {
  return z
    .string()
    .min(1)
    .superRefine((value, ctx) => {
      const problem = pathProblem(value);
      if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
    })
    .meta({ [ARISE_KIND]: "path", description: "Path to a script file, relative to the .arise/ root (or the pack root)." });
}

const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function durationMs(text: string): number | null {
  const m = /^\s*(\d+)\s*(ms|s|m|h|d)\s*$/i.exec(text);
  if (m === null) return null;
  return Number(m[1]) * (UNIT_MS[(m[2] ?? "").toLowerCase()] ?? 0);
}

export function duration(): z.ZodString {
  return z
    .string()
    .refine((value) => durationMs(value) !== null, { message: "expected a duration such as 500ms, 30s, 5m, 2h or 7d" })
    .meta({ [ARISE_KIND]: "duration", pattern: "^\\s*\\d+\\s*(ms|s|m|h|d)\\s*$" });
}

export function rate(): z.ZodString {
  return z
    .string()
    .regex(/^\d+\s*\/\s*(s|m|h|min|sec|hour)$/i, { message: "expected a rate such as 20/min or 5/s" })
    .meta({ [ARISE_KIND]: "rate", pattern: "^\\d+\\s*/\\s*(s|m|h|min|sec|hour)$" });
}

export function templated(): z.ZodType<Record<string, unknown>> {
  return z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
    walkTemplates(value, [], (path, message) => ctx.addIssue({ code: "custom", message, path }));
  });
}

export function walkTemplates(
  value: unknown,
  path: (string | number)[],
  report: (path: (string | number)[], message: string) => void,
): void {
  if (typeof value === "string") {
    for (const issue of templateIssues(value)) report(path, issue.message);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => walkTemplates(item, [...path, i], report));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) walkTemplates(item, [...path, key], report);
  }
}

export function rateText(text: string): string {
  return text
    .replace(/\s+/g, "")
    .replace(/\/min$/i, "/m")
    .replace(/\/sec$/i, "/s")
    .replace(/\/hour$/i, "/h");
}

export function minutes(text: string): number {
  return (durationMs(text) ?? 0) / 60_000;
}

export function seconds(text: string): number {
  return (durationMs(text) ?? 0) / 1000;
}

export const ENABLED = z.boolean().default(true);
export const DESCRIPTION = z.string().default("");
