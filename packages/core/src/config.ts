import { z } from "zod";
import { parse } from "yaml";

export const AgentSchema = z.object({
  role: z.string(),
  model: z.string(),
  description: z.string().default(""),
  access: z.enum(["read-only", "worktree-write"]).default("read-only"),
  step: z.string().optional(),
  system: z.string().optional(),
});

export const ConfigSchema = z.object({
  agents: z.record(AgentSchema).default({
    bellion: { role: "planner", model: "anthropic/claude-opus-5-5", description: "", access: "read-only" },
    jima: { role: "researcher", model: "anthropic/claude-haiku-5-5", description: "", access: "read-only" },
    igris: { role: "implementer", model: "anthropic/claude-sonnet-5-5", description: "", access: "worktree-write" },
    tusk: { role: "reviewer", model: "anthropic/claude-opus-5-5", description: "", access: "read-only" },
    beru: { role: "ci-fixer", model: "anthropic/claude-sonnet-5-5", description: "", access: "worktree-write" },
  }),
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
