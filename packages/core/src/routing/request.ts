import { z } from "zod";

export const RequestSchema = z
  .strictObject({
    source: z.string().min(1),
    text: z.string().trim(),
    channel: z.string().min(1).optional(),
    repo: z.string().min(1).optional(),
    labels: z.record(z.string(), z.string()).optional(),
    actor: z.string().min(1).optional(),
    pipeline: z.string().min(1).optional(),
    attachments: z.array(z.record(z.string(), z.unknown())).optional(),
    body: z.unknown().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    query: z.record(z.string(), z.string()).optional(),
    mode: z.enum(["interactive", "autonomous"]).optional(),
    facts: z.record(z.string(), z.unknown()).optional(),
  })
  .transform((value) => ({
    ...value,
    mode: value.mode ?? (/^(?:webhook|cron|watch):/.test(value.source) ? "autonomous" : "interactive"),
  }));

export const RouteDecisionSchema = z.strictObject({
  by: z.enum(["explicit", "channel", "static", "script", "llm"]),
  rule: z.string(),
  confidence: z.number().min(0).max(1).optional(),
  request: z.string().min(1),
});

export const RoutedSchema = z.strictObject({
  questId: z.string().min(1),
  pipeline: z.string().min(1),
  route: RouteDecisionSchema,
});

export const RejectedSchema = z.strictObject({
  request: z.string().min(1),
  error: z.string().min(1),
  suggestions: z.array(z.string()),
  problems: z.array(z.string()).default([]),
});

export type RequestPayload = z.output<typeof RequestSchema>;
export type RouteDecision = z.output<typeof RouteDecisionSchema>;

export function routingEventProblem(name: string, payload: Record<string, unknown>, source: string): string | null {
  if (!name.startsWith("request.") && name !== "quest.routed") return null;
  if (!source.startsWith("ingress:")) return "reserved routing event: only ingress:* sources may emit it";
  const schema = { "request.received": RequestSchema, "request.rejected": RejectedSchema, "quest.routed": RoutedSchema }[name];
  if (schema === undefined) return "unknown reserved routing event";
  const parsed = schema.safeParse(payload);
  return parsed.success ? null : parsed.error.message;
}
