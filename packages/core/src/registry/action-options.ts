import { z } from "zod";
import { parseDuration } from "../cron/schedule.js";
import { EventRefSchema, PollSchema, ReactSchema, WatchCallSchema } from "./schemas.js";

export const AgentOptionsSchema = z
  .object({
    agent: z.string().min(1),
    prompt: z.string().default(""),
    checkpoint: z.string().optional(),
    verdict: z.string().optional(),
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

export const ScriptOptionsSchema = z
  .object({
    run: z.string().optional(),
    shell: z.string().optional(),
    args: z.array(z.string()).default([]),
    env: z.record(z.string()).default({}),
    timeoutSec: z.number().positive().optional(),
    every: z.string().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (nonEmpty(v.run) === nonEmpty(v.shell)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "script needs exactly one of run (a script file) or shell (a command line)" });
    }
    if (v.every !== undefined && parseDuration(v.every) === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["every"], message: `every "${v.every}" is not a duration like 60s or 5m` });
    }
  });

const EventRefsSchema = z.union([EventRefSchema, z.array(EventRefSchema)]);

export const WaitOptionsSchema = z
  .object({
    until: EventRefsSchema.optional(),
    failOn: EventRefsSchema.optional(),
    poll: PollSchema.optional(),
    watch: WatchCallSchema.optional(),
    react: z.array(ReactSchema).default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    const until = v.until === undefined ? [] : [v.until].flat();
    if (until.length === 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "wait needs until: { event, if }" });
    const every = v.watch?.every ?? v.poll?.every;
    if (every !== undefined && parseDuration(every) === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: v.watch?.every !== undefined ? ["watch", "every"] : ["poll", "every"],
        message: `every "${every}" is not a duration like 60s or 5m`,
      });
    }
  });

export const WaitOutputsSchema = z.object({ event: z.string(), payload: z.record(z.unknown()) });

export const TextOptionsSchema = z
  .object({ text: z.string().optional(), kind: z.string().default("info"), deliver: z.array(z.string()).optional() })
  .strict();

export const TextOutputsSchema = z.object({ text: z.string() });

export const ScriptOutputsSchema = z.record(z.unknown());

export type ScriptOptions = z.infer<typeof ScriptOptionsSchema>;
export type WaitOptions = z.infer<typeof WaitOptionsSchema>;

export const CORE_OPTIONS: Record<string, z.ZodTypeAny> = {
  agent: AgentOptionsSchema,
  script: ScriptOptionsSchema,
  wait: WaitOptionsSchema,
  approval: TextOptionsSchema,
  "channel.send": TextOptionsSchema,
  "event.emit": z
    .object({
      event: z.string().min(1),
      payload: z.record(z.unknown()).default({}),
      payloadMap: z.record(z.string()).default({}),
      key: z.string().optional(),
    })
    .strict(),
  "facts.set": z.object({ values: z.record(z.unknown()) }).strict(),
  "pipeline.start": z
    .object({
      pipeline: z.string().min(1),
      repo: z.string().optional(),
      prompt: z.string().default(""),
      facts: z.record(z.unknown()).default({}),
      labels: z.record(z.string()).default({}),
    })
    .strict(),
  "cron.run": z.object({ cron: z.string().min(1) }).strict(),
};
