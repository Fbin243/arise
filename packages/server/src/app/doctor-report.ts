import { createHash } from "node:crypto";
import { z } from "zod";

export const DoctorActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("retry"), step: z.string().min(1) }),
  z.strictObject({ kind: z.literal("unpause") }),
  z.strictObject({ kind: z.literal("resume"), text: z.string().min(1).max(8000) }),
]);

export const DoctorReportSchema = z.strictObject({
  health: z.string().max(2000),
  root_cause: z.string().max(16000),
  evidence: z.array(z.string().max(2000)).max(100),
  solutions: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        summary: z.string().max(4000),
        risk: z.string().max(4000),
        actions: z.array(DoctorActionSchema).max(5),
      }),
    )
    .max(5),
});

export function reportDigest(report: z.output<typeof DoctorReportSchema>): string {
  return createHash("sha256").update(JSON.stringify(report)).digest("hex");
}
