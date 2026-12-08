import { z } from "zod";
import { parseDuration } from "../cron/schedule.js";
import { durationMs, pathProblem } from "./schemas/common.js";
import { TriggerDeclarationSchema } from "./schemas/trigger.js";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

export const AgentOptionsSchema = z.strictObject({
  agent: z.string().min(1),
  prompt: z.string().default(""),
  checkpoint: z.string().optional(),
  session: z.string().min(1).optional(),
  outputs: z.record(z.string(), z.unknown()).optional(),
  skills: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  mcps: z.array(z.string()).default([]),
  model: z.string().optional(),
  workdir: z.string().optional(),
  repo: z.string().optional(),
});

export const AgentOutputsSchema = z.record(z.string(), z.unknown());

const nonEmpty = (v: string | undefined): boolean => v !== undefined && v.trim() !== "";

const EnvSchema = z.union([
  z.array(z.string().regex(NAME, "expected an environment variable name")),
  z.record(z.string(), z.string().regex(REF, "an env value is a $" + "{NAME} reference, never a literal")),
]);

export const ScriptOptionsSchema = z
  .strictObject({
    run: z.string().optional(),
    shell: z.string().optional(),
    args: z.array(z.string()).default([]),
    env: EnvSchema.optional(),
    timeout: z.string().optional(),
    every: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (nonEmpty(v.run) === nonEmpty(v.shell)) {
      ctx.addIssue({ code: "custom", message: "script needs exactly one of run (a script file) or shell (a command line)" });
    }
    if (v.run !== undefined) {
      const problem = pathProblem(v.run);
      if (problem !== undefined) ctx.addIssue({ code: "custom", path: ["run"], message: problem });
    }
    if (v.shell !== undefined && /[\r\n]|^#!/.test(v.shell)) {
      ctx.addIssue({
        code: "custom",
        path: ["shell"],
        message: "shell is one command line, not inline code; put logic in a script file",
      });
    }
    if (v.timeout !== undefined && durationMs(v.timeout) === null) {
      ctx.addIssue({ code: "custom", path: ["timeout"], message: `timeout "${v.timeout}" is not a duration like 30s or 5m` });
    }
    if (v.every !== undefined && parseDuration(v.every) === null) {
      ctx.addIssue({ code: "custom", path: ["every"], message: `every "${v.every}" is not a duration like 60s or 5m` });
    }
  });

export const WatchCallSchema = z.strictObject({
  uses: z.string().min(1),
  with: z.record(z.string(), z.unknown()).default({}),
  every: z.string().optional(),
});

export const WaitTriggersSchema = z.array(TriggerDeclarationSchema).min(1);
const TriggerListSchema = z.unknown().transform((value, ctx) => {
  const parsed = WaitTriggersSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues) {
    ctx.addIssue({ code: "custom", path: issue.path.map(String), message: issue.message });
  }
  return z.NEVER;
});

export const WaitOptionsSchema = z
  .strictObject({
    triggers: TriggerListSchema,
    watch: WatchCallSchema.optional(),
  })
  .superRefine((v, ctx) => {
    const every = v.watch?.every;
    if (every !== undefined && parseDuration(every) === null) {
      ctx.addIssue({ code: "custom", path: ["watch", "every"], message: `every "${every}" is not a duration like 60s or 5m` });
    }
  });

export const CallOptionsSchema = z.strictObject({
  pipeline: z.string().min(1),
  repo: z.string().optional(),
  prompt: z.string().default(""),
  facts: z.record(z.string(), z.unknown()).default({}),
  labels: z.record(z.string(), z.string()).default({}),
  result: z.string().optional(),
});

export const CallOutputsSchema = z.object({
  questId: z.string(),
  steps: z.record(z.string(), z.record(z.string(), z.unknown())),
  result: z.record(z.string(), z.unknown()),
});

export const WaitOutputsSchema = z.object({ event: z.string(), payload: z.record(z.string(), z.unknown()) });
export const WaitResolveOptionsSchema = z.strictObject({ outcome: z.enum(["success", "fail"]) });

export const TextOptionsSchema = z.strictObject({
  message: z.string().optional(),
  kind: z.string().default("info"),
  deliver: z.array(z.string()).optional(),
});

export const ApprovalOptionsSchema = TextOptionsSchema.extend({ preview: z.string().optional() });

export const TextOutputsSchema = z.object({ text: z.string() });

export const ScriptOutputsSchema = z.record(z.string(), z.unknown());

export type ScriptOptions = z.infer<typeof ScriptOptionsSchema>;
export type WaitOptions = z.infer<typeof WaitOptionsSchema>;

export const CORE_OPTIONS: Record<string, z.ZodTypeAny> = {
  agent: AgentOptionsSchema,
  script: ScriptOptionsSchema,
  wait: WaitOptionsSchema,
  "wait.resolve": WaitResolveOptionsSchema,
  approval: ApprovalOptionsSchema,
  "channel.send": TextOptionsSchema,
  "event.emit": z.strictObject({
    event: z.string().min(1),
    payload: z.record(z.string(), z.unknown()).default({}),
    key: z.string().optional(),
  }),
  "facts.set": z.strictObject({ values: z.record(z.string(), z.unknown()) }),
  "pipeline.start": z.strictObject({
    pipeline: z.string().min(1).optional(),
    repo: z.string().optional(),
    prompt: z.string().default(""),
    facts: z.record(z.string(), z.unknown()).default({}),
    labels: z.record(z.string(), z.string()).default({}),
  }),
  "pipeline.call": CallOptionsSchema,
  "cron.run": z.strictObject({ cron: z.string().min(1) }),
};
