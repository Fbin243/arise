import { z } from "@arise/sdk";

export const GithubConfigSchema = z.object({
  merge: z
    .object({
      auto: z.boolean().default(true),
      maxDiffLines: z.number().int().positive().default(400),
      protectedPaths: z.array(z.string()).default([".env*", ".github/**", "**/migrations/**"]),
      requireReview: z.boolean().default(true),
      requireVerify: z.boolean().default(true),
      ciOptional: z.boolean().default(false),
      requiredChecks: z.array(z.string()).default([]),
    })
    .prefault({}),
  postMerge: z.object({ revertOnDeployFailure: z.boolean().default(true), autoMergeRevert: z.boolean().default(false) }).prefault({}),
});

export type GithubConfig = z.infer<typeof GithubConfigSchema>;
