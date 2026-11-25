import { z } from "zod";
import { parseDuration } from "../cron/schedule.js";
import { durationMs, pathProblem } from "./schemas/common.js";
import { TriggerDeclarationSchema } from "./schemas/trigger.js";
import { z as v4 } from "zod/v4";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

export const AgentOptionsSchema = z
  .object({
    agent: z.string().min(1),
    prompt: z.string().default(""),
    checkpoint: z.string().optional(),
    outputs: z.record(z.unknown()).optional(),
    skills: z.array(z.string()).default([]),
    tools: z.array(z.string()).default([]),
    mcps: z.array(z.string()).default([]),
    model: z.string().optional(),
    workdir: z.string().optional(),
    repo: z.string().optional(),
  })
  .strict();

export const AgentOutputsSchema = z.record(z.unknown());

const nonEmpty = (v: string | undefined): boolean => v !== undefined && v.trim() !== "";

const EnvSchema = z.union([
  z.array(z.string().regex(NAME, "expected an environment variable name")),
  z.record(z.string().regex(REF, "an env value is a $" + "{NAME} reference, never a literal")),
]);

export const ScriptOptionsSchema = z
  .object({
    run: z.string().optional(),
    shell: z.string().optional(),
    args: z.array(z.string()).default([]),
    env: EnvSchema.optional(),
    timeout: z.string().optional(),
    every: z.string().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (nonEmpty(v.run) === nonEmpty(v.shell)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "script needs exactly one of run (a script file) or shell (a command line)" });
    }
    if (v.run !== undefined) {
      const problem = pathProblem(v.run);
      if (problem !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["run"], message: problem });
    }
    if (v.shell !== undefined && /[\r\n]|^#!/.test(v.shell)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shell"],
        message: "shell is one command line, not inline code; put logic in a script file",
      });
    }
    if (v.timeout !== undefined && durationMs(v.timeout) === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["timeout"], message: `timeout "${v.timeout}" is not a duration like 30s or 5m` });
    }
    if (v.every !== undefined && parseDuration(v.every) === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["every"], message: `every "${v.every}" is not a duration like 60s or 5m` });
    }
  });

export const WatchCallSchema = z
  .object({
    uses: z.string().min(1),
    with: z.record(z.unknown()).default({}),
    every: z.string().optional(),
  })
  .strict();

export const WaitTriggersSchema = v4.array(TriggerDeclarationSchema).min(1);
const TriggerListSchema = z.unknown().transform((value, ctx) => {
  const parsed = WaitTriggersSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: issue.path.map(String), message: issue.message });
  }
  return z.NEVER;
});

export const WaitOptionsSchema = z
  .object({
    triggers: TriggerListSchema,
    watch: WatchCallSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const every = v.watch?.every;
    if (every !== undefined && parseDuration(every) === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["watch", "every"], message: `every "${every}" is not a duration like 60s or 5m` });
    }
  });

export const CallOptionsSchema = z
  .object({
    pipeline: z.string().min(1),
    repo: z.string().optional(),
    prompt: z.string().default(""),
    facts: z.record(z.unknown()).default({}),
    labels: z.record(z.string()).default({}),
    result: z.string().optional(),
  })
  .strict();

export const CallOutputsSchema = z.object({
  questId: z.string(),
  steps: z.record(z.record(z.unknown())),
  result: z.record(z.unknown()),
});

export const WaitOutputsSchema = z.object({ event: z.string(), payload: z.record(z.unknown()) });
export const WaitResolveOptionsSchema = z.object({ outcome: z.union([z.literal("success"), z.literal("fail")]) }).strict();

export const TextOptionsSchema = z
  .object({
    message: z.string().optional(),
    kind: z.string().default("info"),
    deliver: z.array(z.string()).optional(),
  })
  .strict();

export const TextOutputsSchema = z.object({ text: z.string() });

export const ScriptOutputsSchema = z.record(z.unknown());

export type ScriptOptions = z.infer<typeof ScriptOptionsSchema>;
export type WaitOptions = z.infer<typeof WaitOptionsSchema>;

export const CORE_OPTIONS: Record<string, z.ZodTypeAny> = {
  agent: AgentOptionsSchema,
  script: ScriptOptionsSchema,
  wait: WaitOptionsSchema,
  "wait.resolve": WaitResolveOptionsSchema,
  approval: TextOptionsSchema,
  "channel.send": TextOptionsSchema,
  "event.emit": z
    .object({
      event: z.string().min(1),
      payload: z.record(z.unknown()).default({}),
      key: z.string().optional(),
    })
    .strict(),
  "facts.set": z.object({ values: z.record(z.unknown()) }).strict(),
  "pipeline.start": z
    .object({
      pipeline: z.string().min(1).optional(),
      repo: z.string().optional(),
      prompt: z.string().default(""),
      facts: z.record(z.unknown()).default({}),
      labels: z.record(z.string()).default({}),
    })
    .strict(),
  "pipeline.call": CallOptionsSchema,
  "cron.run": z.object({ cron: z.string().min(1) }).strict(),
};
