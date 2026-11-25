import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import { type ZodType, z } from "zod";

function describe(error: { issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }> }): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.map(String).join(".");
      return path === "" || issue.message.includes(path) ? issue.message : `${path}: ${issue.message}`;
    })
    .join("; ");
}

export function valid<Target extends keyof ValidationTargets, Schema extends ZodType>(target: Target, schema: Schema) {
  return zValidator(target, schema, (result, c): Response | undefined => {
    if (result.success) return;
    return c.json({ error: describe(result.error) }, 400);
  });
}

export const record = z.record(z.string(), z.unknown());
export const optionalText = z.string().trim().optional();
export const requiredText = (label: string) =>
  z
    .string({ error: (issue) => (issue.input === undefined ? `${label} required` : undefined) })
    .trim()
    .min(1, `${label} required`);
export const scopeQuery = z.object({ scope: z.string().optional(), repo: z.string().optional() });
