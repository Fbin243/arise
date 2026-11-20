import { z } from "zod";

export const DecideSignalSchema = z.object({
  kind: z.literal("decide"),
  choice: z.string().min(1),
  note: z.string().optional(),
  quest: z.string().min(1).optional(),
});

export const MessageSignalSchema = z.object({
  kind: z.literal("message"),
  text: z.string().min(1),
  quest: z.string().min(1).optional(),
});

export const ResumeSignalSchema = z.object({
  kind: z.literal("resume"),
  quest: z.string().min(1).optional(),
});

export const StopSignalSchema = z.object({
  kind: z.literal("stop"),
  reason: z.string().optional(),
  quest: z.string().min(1).optional(),
});

export const SignalSchema = z.discriminatedUnion("kind", [DecideSignalSchema, MessageSignalSchema, ResumeSignalSchema, StopSignalSchema]);

export type DecideSignal = z.infer<typeof DecideSignalSchema>;
export type MessageSignal = z.infer<typeof MessageSignalSchema>;
export type ResumeSignal = z.infer<typeof ResumeSignalSchema>;
export type StopSignal = z.infer<typeof StopSignalSchema>;
export type Signal = z.infer<typeof SignalSchema>;
export type StepSignal = DecideSignal | MessageSignal;

export function isStepSignal(signal: Signal): signal is StepSignal {
  return signal.kind === "decide" || signal.kind === "message";
}

export function questOf(signal: Signal): string | undefined {
  return signal.quest;
}
