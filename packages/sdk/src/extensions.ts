import { z } from "zod";
import type { EmittedEvent } from "./integration.js";
import type { Signal } from "./signals.js";
import type { NotifyEvent } from "./port-types.js";
import type { AgentRuntime } from "./runtime.js";

export type GuardrailPoint = "beforeAgent" | "afterAgent" | "beforeStep" | "afterStep";

export interface GuardrailInput {
  point: GuardrailPoint;
  input: Record<string, unknown>;
}

export const GuardrailDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("allow") }).strict(),
  z.object({ decision: z.literal("block"), reason: z.string().min(1), needsHuman: z.boolean().optional() }).strict(),
  z.object({ decision: z.literal("modify"), input: z.record(z.unknown()) }).strict(),
  z.object({ decision: z.literal("retry"), reason: z.string().min(1) }).strict(),
]);

export type GuardrailDecision = z.infer<typeof GuardrailDecisionSchema>;

export interface Guardrail {
  id: string;
  points: readonly GuardrailPoint[];
  evaluate(input: GuardrailInput): Promise<GuardrailDecision>;
}

export function defineGuardrail(def: Guardrail): Guardrail {
  return { ...def, evaluate: async (input) => GuardrailDecisionSchema.parse(await def.evaluate(input)) };
}

export interface Channel {
  id: string;
  send(message: NotifyEvent): Promise<void>;
  receive?(): AsyncIterable<Signal>;
}

export function defineChannel<C extends Channel>(channel: C): C {
  return channel;
}

export interface Watcher<O = unknown> {
  id: string;
  options: z.ZodType<O, z.ZodTypeDef, unknown>;
  run(input: { params: O; state: Record<string, unknown> }): Promise<{ events: EmittedEvent[]; state: Record<string, unknown> }>;
}

export function defineWatcher<O>(watcher: Watcher<O>): Watcher {
  return { ...watcher, run: (input) => watcher.run({ ...input, params: watcher.options.parse(input.params) }) };
}

export interface RuntimeDefinition {
  id: string;
  runtime: AgentRuntime;
}

export function defineRuntime(runtime: RuntimeDefinition): RuntimeDefinition {
  return runtime;
}
