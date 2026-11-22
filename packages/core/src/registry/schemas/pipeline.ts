import { z } from "zod/v4";
import { ARISE_KIND, DESCRIPTION, ENABLED, duration, expr, minutes, seconds, template, templated } from "./common.js";

export const LoopRuleSchema = z.strictObject({
  goto: z.string().min(1),
  when: expr().optional(),
  prompt: template().default("{{detail}}"),
  checkpoint: template().optional(),
  maxLoops: z.number().int().nonnegative().optional(),
  exhausted: template().optional(),
});

const OnSchema = z.strictObject({
  fail: LoopRuleSchema.optional(),
  revise: LoopRuleSchema.optional(),
  timeout: LoopRuleSchema.optional(),
});

export const MapSchema = z.strictObject({
  over: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/, "expected a dotted path such as steps.topics.outputs.items")
    .meta({ [ARISE_KIND]: "ref", description: "Dotted path to the list to fan out over, such as steps.plan.outputs.items." }),
  maxParallel: z.number().int().min(1).max(64).default(4),
  as: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "expected a name such as item")
    .default("item"),
});

const RetrySchema = z.strictObject({
  max: z.number().int().nonnegative().optional(),
  backoff: z.union([duration(), z.array(duration()).min(1)]).optional(),
});

export const StepDocSchema = z.strictObject({
  id: z.string().min(1),
  uses: z.string().min(1),
  with: templated().prefault({}),
  stage: z.string().optional(),
  needs: z.array(z.string()).default([]),
  when: expr().optional(),
  map: MapSchema.optional(),
  emit: z.string().optional(),
  resume: z.boolean().default(false),
  timeout: duration().optional(),
  idle: duration().optional(),
  maxWait: duration().optional(),
  remind: duration().optional(),
  retry: RetrySchema.optional(),
  on: OnSchema.prefault({}),
});

export const CancelStepSchema = z.strictObject({
  id: z.string().min(1),
  uses: z.string().min(1),
  with: templated().prefault({}),
  timeout: duration().optional(),
});

const PipelineOnSchema = z.strictObject({
  cancel: z.array(CancelStepSchema).default([]),
});

export const PipelineLimitsSchema = z.strictObject({
  maxLoops: z.number().int().nonnegative().optional(),
  maxMinutes: z.number().positive().optional(),
  maxCostUsd: z.number().positive().optional(),
});

export const PipelineDocSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  guardrails: z.array(z.string()).default([]),
  deliver: z.array(z.string()).default([]),
  limits: PipelineLimitsSchema.optional(),
  steps: z.array(StepDocSchema).min(1),
  on: PipelineOnSchema.prefault({}),
  enabled: ENABLED,
});

export type LoopRule = z.output<typeof LoopRuleSchema>;
export type StepDoc = z.output<typeof StepDocSchema>;
export type PipelineDoc = z.output<typeof PipelineDocSchema>;

export interface StepRules {
  fail?: LoopRule;
  revise?: LoopRule;
  timeout?: LoopRule;
}

export interface RetryPolicy {
  max?: number | undefined;
  backoffSec?: number[] | undefined;
}

export interface StepMap {
  over: string;
  maxParallel: number;
  as: string;
}

export interface Step {
  id: string;
  uses: string;
  with: Record<string, unknown>;
  stage?: string | undefined;
  needs: string[];
  when?: string | undefined;
  map?: StepMap | undefined;
  emit?: string | undefined;
  resume: boolean;
  timeoutMin?: number | undefined;
  idleMin?: number | undefined;
  maxWaitMin?: number | undefined;
  remindMin?: number | undefined;
  retry?: RetryPolicy | undefined;
  on: StepRules;
}

export interface PipelineLimits {
  maxFixLoops?: number | undefined;
  maxMinutes?: number | undefined;
  maxCostPerQuestUsd?: number | undefined;
}

export interface PipelineDef {
  id: string;
  description: string;
  guardrails: string[];
  deliver: string[];
  limits?: PipelineLimits | undefined;
  steps: Step[];
  onCancel: Step[];
  enabled: boolean;
}

function backoffOf(value: string | string[]): number[] {
  return (Array.isArray(value) ? value : [value]).map(seconds);
}

function lowerTiming(doc: StepDoc): Pick<Step, "timeoutMin" | "idleMin" | "maxWaitMin" | "remindMin" | "retry"> {
  return {
    ...(doc.timeout === undefined ? {} : { timeoutMin: minutes(doc.timeout) }),
    ...(doc.idle === undefined ? {} : { idleMin: minutes(doc.idle) }),
    ...(doc.maxWait === undefined ? {} : { maxWaitMin: minutes(doc.maxWait) }),
    ...(doc.remind === undefined ? {} : { remindMin: minutes(doc.remind) }),
    ...(doc.retry === undefined
      ? {}
      : {
          retry: {
            ...(doc.retry.max === undefined ? {} : { max: doc.retry.max }),
            ...(doc.retry.backoff === undefined ? {} : { backoffSec: backoffOf(doc.retry.backoff) }),
          },
        }),
  };
}

export function lowerStep(doc: StepDoc): Step {
  const { on } = doc;
  return {
    id: doc.id,
    uses: doc.uses,
    with: doc.with,
    ...(doc.stage === undefined ? {} : { stage: doc.stage }),
    needs: doc.needs,
    ...(doc.when === undefined ? {} : { when: doc.when }),
    ...(doc.map === undefined ? {} : { map: { over: doc.map.over, maxParallel: doc.map.maxParallel, as: doc.map.as } }),
    ...(doc.emit === undefined ? {} : { emit: doc.emit }),
    resume: doc.resume,
    ...lowerTiming(doc),
    on: {
      ...(on.fail === undefined ? {} : { fail: on.fail }),
      ...(on.revise === undefined ? {} : { revise: on.revise }),
      ...(on.timeout === undefined ? {} : { timeout: on.timeout }),
    },
  };
}

function lowerCancelStep(doc: z.output<typeof CancelStepSchema>): Step {
  return {
    id: doc.id,
    uses: doc.uses,
    with: doc.with,
    needs: [],
    resume: false,
    ...(doc.timeout === undefined ? {} : { timeoutMin: minutes(doc.timeout) }),
    on: {},
  };
}

export function lowerPipeline(doc: PipelineDoc, id: string): PipelineDef {
  const limits = doc.limits;
  return {
    id,
    description: doc.description,
    guardrails: doc.guardrails,
    deliver: doc.deliver,
    ...(limits === undefined
      ? {}
      : {
          limits: {
            ...(limits.maxLoops === undefined ? {} : { maxFixLoops: limits.maxLoops }),
            ...(limits.maxMinutes === undefined ? {} : { maxMinutes: limits.maxMinutes }),
            ...(limits.maxCostUsd === undefined ? {} : { maxCostPerQuestUsd: limits.maxCostUsd }),
          },
        }),
    steps: doc.steps.map(lowerStep),
    onCancel: doc.on.cancel.map(lowerCancelStep),
    enabled: doc.enabled,
  };
}

export const StepSchema = StepDocSchema.transform(lowerStep);
export const PipelineSchema = PipelineDocSchema.transform((doc) => lowerPipeline(doc, doc.id ?? "pipeline"));
