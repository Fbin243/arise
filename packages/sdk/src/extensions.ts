import { z } from "zod";
import type { EmittedEvent, ProbeContext, WebhookParseContext } from "./integration.js";
import type { Signal } from "./signals.js";
import type { NotifyEvent, Ports } from "./port-types.js";
import type { AgentRuntime } from "./runtime.js";

export type GuardrailPoint = "beforeAgent" | "afterAgent" | "beforeStep" | "afterStep";

export interface GuardrailInput {
  point: GuardrailPoint;
  input: Record<string, unknown>;
}

export const GuardrailDecisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("allow") }),
  z.strictObject({ decision: z.literal("block"), reason: z.string().min(1), needsHuman: z.boolean().optional() }),
  z.strictObject({ decision: z.literal("modify"), input: z.record(z.string(), z.unknown()) }),
  z.strictObject({ decision: z.literal("retry"), reason: z.string().min(1) }),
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

export interface WatcherInput<O = unknown, C = unknown> {
  protocol: string;
  params: O;
  state: Record<string, unknown>;
  config: C;
  ports?: Ports;
  env: (name: string) => string | undefined;
  repoPath: string | undefined;
  quest: ProbeContext["quest"];
  now: number;
  eventKeys?: WebhookParseContext["eventKeys"];
}

export type WatcherRunInput<O = unknown, C = unknown> = {
  params: O;
  state: Record<string, unknown>;
} & Partial<Omit<WatcherInput<O, C>, "params" | "state">>;

export interface Watcher<O = unknown, C = unknown> {
  id: string;
  options: z.ZodType<O, unknown>;
  config?: z.ZodType<C, unknown>;
  emits?: readonly string[];
  every?: string;
  run(input: WatcherRunInput<O, C>): Promise<{ events: EmittedEvent[]; state: Record<string, unknown> }>;
}

export function defineWatcher<O, C = unknown>(watcher: Watcher<O, C>): Watcher {
  const configSchema: z.ZodTypeAny = watcher.config ?? z.unknown();
  return {
    ...watcher,
    run: (input) => {
      const config = configSchema.parse(input.config);
      return watcher.run({
        protocol: input.protocol === undefined || input.protocol === "" ? "watch" : input.protocol,
        params: watcher.options.parse(input.params),
        state: input.state,
        config: config as C,
        ...(input.ports === undefined ? {} : { ports: input.ports }),
        env: input.env ?? (() => undefined),
        repoPath: input.repoPath,
        quest: input.quest,
        now: input.now ?? Date.now(),
        ...(input.eventKeys === undefined ? {} : { eventKeys: input.eventKeys }),
      });
    },
  };
}

export interface RuntimeDefinition {
  id: string;
  runtime: AgentRuntime;
}

export function defineRuntime(runtime: RuntimeDefinition): RuntimeDefinition {
  return runtime;
}
