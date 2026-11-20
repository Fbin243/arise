import { z } from "zod";
import type { AgentInfo, Capability } from "./caps.js";
import type { StepSignal } from "./signals.js";

export type OutcomeKind = "success" | "fail" | "revise" | "wait" | "halt" | "timeout" | "retry" | "pause";

export interface ActionResult<Out = Record<string, unknown>> {
  kind: OutcomeKind;
  detail: string;
  outputs?: Out;
  needsHuman?: boolean;
}

export function outcome(kind: OutcomeKind, detail?: string): ActionResult<never>;
export function outcome<Out>(kind: OutcomeKind, detail: string, outputs: Out): ActionResult<Out>;
export function outcome<Out>(kind: OutcomeKind, detail = "", outputs?: Out): ActionResult<Out> {
  return outputs === undefined ? { kind, detail } : { kind, detail, outputs };
}

export interface FactsView {
  get(key: string): unknown;
  all(): Record<string, unknown>;
}

export interface FactsApi extends FactsView {
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

export interface QuestView {
  id: string;
  repoId: string | null;
  repoPath: string | null;
  title: string;
  prompt: string;
  ref: string | null;
  workdir: string | null;
  pipeline: string;
  sessionId: string | null;
  stage: string;
  fixLoops: number;
  needsHuman: boolean;
}

export interface StepInfo {
  id: string;
  stage: string;
  timeoutMin?: number;
  rules: { fail: boolean; revise: boolean; timeout: boolean };
}

export interface StepInput {
  prompt: string;
  checkpoint?: string;
}

export type StepOutputsView = Record<string, Record<string, unknown>>;

export interface StepContext<O = unknown, C = unknown> {
  with: O;
  config: C;
  quest: QuestView;
  step: StepInfo;
  input: StepInput | undefined;
  entering: boolean;
  facts: FactsView;
  steps: StepOutputsView;
  signal: AbortSignal;
  use<I>(cap: Capability<I>): I;
}

export interface SignalResult<Out = Record<string, unknown>> {
  handled: boolean;
  error?: string;
  status?: "success" | "revise" | "fail";
  detail?: string;
  rerun?: boolean;
  event?: { kind: string; detail: string };
  outputs?: Out;
}

export interface ParallelView {
  agent(ref: string): AgentInfo | undefined;
}

export interface ActionDefinition {
  id: string;
  options: z.ZodTypeAny;
  outputs: z.ZodTypeAny;
  requires: readonly Capability<unknown>[];
  parallelSafe(options: unknown, view: ParallelView): boolean;
  run(ctx: StepContext): Promise<ActionResult>;
  signal?(ctx: StepContext, signal: StepSignal): Promise<SignalResult>;
}

export interface ActionSpec<O, Out, S extends z.ZodTypeAny> {
  id: string;
  options: z.ZodType<O, z.ZodTypeDef, unknown>;
  outputs?: z.ZodType<Out, z.ZodTypeDef, unknown>;
  config?: S;
  requires?: readonly Capability<unknown>[];
  parallelSafe?: boolean | ((options: O, view: ParallelView) => boolean);
  run(ctx: StepContext<O, z.infer<S>>): Promise<ActionResult<Out>>;
  signal?(ctx: StepContext<O, z.infer<S>>, signal: StepSignal): Promise<SignalResult<Out>>;
}

export function defineAction<O, Out = Record<string, unknown>, S extends z.ZodTypeAny = z.ZodUnknown>(
  spec: ActionSpec<O, Out, S>,
): ActionDefinition {
  const configSchema: z.ZodTypeAny = spec.config ?? z.unknown();
  const outputSchema: z.ZodTypeAny = spec.outputs ?? z.record(z.unknown());
  const narrow = (ctx: StepContext): StepContext<O, z.infer<S>> => ({
    ...ctx,
    with: spec.options.parse(ctx.with),
    config: configSchema.parse(ctx.config),
  });
  const check = <R extends { outputs?: unknown }>(result: R) => {
    const { outputs, ...rest } = result;
    return outputs === undefined ? rest : { ...rest, outputs: outputSchema.parse(outputs) };
  };
  const { signal } = spec;
  const parallel = spec.parallelSafe ?? false;
  return {
    id: spec.id,
    options: spec.options,
    outputs: outputSchema,
    requires: spec.requires ?? [],
    parallelSafe: (options, view) => {
      if (typeof parallel !== "function") return parallel;
      const parsed = spec.options.safeParse(options);
      return parsed.success && parallel(parsed.data, view);
    },
    run: async (ctx) => check(await spec.run(narrow(ctx))),
    ...(signal === undefined ? {} : { signal: async (ctx: StepContext, s: StepSignal) => check(await signal(narrow(ctx), s)) }),
  };
}
