import { z } from "zod";
import { parse } from "yaml";

export const AgentOverrideSchema = z.object({
  name: z.string().optional(),
  role: z.string().optional(),
  model: z.string().optional(),
  description: z.string().optional(),
  access: z.enum(["read-only", "worktree-write"]).optional(),
  system: z.string().optional(),
  enabled: z.boolean().optional(),
});

export type AgentOverride = z.infer<typeof AgentOverrideSchema>;

export const ConfigSchema = z.object({
  pipeline: z.string().default("code-quest"),
  agents: z.record(AgentOverrideSchema).default({}),
  verify: z
    .object({
      commands: z.array(z.object({ name: z.string(), run: z.string(), serial: z.boolean().default(false) })).default([]),
      summarizer: z.object({ model: z.string().default("anthropic/claude-haiku-5-5") }).default({}),
    })
    .default({}),
  plan: z
    .object({
      mode: z.enum(["grill", "direct", "auto"]).default("auto"),
      maxQuestionRounds: z.number().int().positive().default(5),
      maxRevisionRounds: z.number().int().positive().default(3),
    })
    .default({}),
  merge: z
    .object({
      auto: z.boolean().default(true),
      maxDiffLines: z.number().int().positive().default(400),
      protectedPaths: z.array(z.string()).default([".env*", ".github/**", "**/migrations/**"]),
      requireReview: z.boolean().default(true),
      ciOptional: z.boolean().default(false),
      baseBranch: z.string().default("main"),
    })
    .default({}),
  limits: z
    .object({
      maxConcurrent: z.number().int().positive().default(2),
      maxFixLoops: z.number().int().nonnegative().default(3),
      maxMinutes: z.number().positive().default(60),
      maxCostPerQuestUsd: z.number().positive().default(5),
      maxCostPerDayUsd: z.number().positive().default(20),
    })
    .default({}),
  research: z.object({ provider: z.enum(["chatgpt-web", "claude-web"]).default("chatgpt-web") }).default({}),
  notify: z.object({ locale: z.string().default("vi") }).default({}),
  postMerge: z.object({ revertOnDeployFailure: z.boolean().default(true), autoMergeRevert: z.boolean().default(false) }).default({}),
});

export type AriseConfig = z.infer<typeof ConfigSchema>;

export function parseConfig(yamlText: string): AriseConfig {
  return ConfigSchema.parse(parse(yamlText) ?? {});
}
