import { type ActionResult, type StepContext, caps, defineAction, outcome, z } from "@arise/sdk";

const CommitOptions = z.object({ message: z.string().optional() }).strict();
const NoOptions = z.object({}).strict();

function lacksRepo(ctx: StepContext, action: string): ActionResult | undefined {
  return ctx.use(caps.repo).available() ? undefined : outcome("fail", `${action} needs a quest with a repository; this quest has none`);
}

export const repoDiffAction = defineAction({
  id: "repo.diff",
  options: NoOptions,
  outputs: z.object({ diff: z.string() }),
  requires: [caps.repo],
  parallelSafe: true,
  async run(ctx) {
    const repo = ctx.use(caps.repo);
    const diff = repo.available() ? await repo.diff() : "";
    return outcome("success", diff === "" ? "no changes" : `${String(diff.split("\n").length)} lines`, { diff });
  },
});

export const repoCommitAction = defineAction({
  id: "repo.commit",
  options: CommitOptions,
  outputs: z.object({ committed: z.boolean() }),
  requires: [caps.repo],
  async run(ctx) {
    const missing = lacksRepo(ctx, "repo.commit");
    if (missing !== undefined) return missing;
    const committed = await ctx.use(caps.repo).save(ctx.with.message ?? `quest: ${ctx.step.id}`);
    return outcome("success", committed ? "committed" : "nothing to commit", { committed });
  },
});

export const repoPushAction = defineAction({
  id: "repo.push",
  options: NoOptions,
  outputs: z.object({ pushed: z.boolean() }),
  requires: [caps.repo],
  async run(ctx) {
    const missing = lacksRepo(ctx, "repo.push");
    if (missing !== undefined) return missing;
    if (!(await ctx.use(caps.repo).publish())) return outcome("halt");
    return outcome("success", "pushed", { pushed: true });
  },
});

export const repoRebaseAction = defineAction({
  id: "repo.rebase",
  options: NoOptions,
  outputs: z.object({ rebased: z.boolean() }),
  requires: [caps.repo],
  async run(ctx) {
    const missing = lacksRepo(ctx, "repo.rebase");
    if (missing !== undefined) return missing;
    if (!(await ctx.use(caps.repo).update())) return outcome("halt");
    return outcome("success", "rebased", { rebased: true });
  },
});
