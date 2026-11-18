import { defineProbe, z } from "@arise/sdk";
import { withEffectiveCi } from "./checks.js";
import type { GithubConfig } from "./config.js";
import { eventsFromSnapshot, hintOf } from "./events.js";
import type { ClientFactory } from "./types.js";

const OptionsSchema = z.object({
  repo: z.string().optional(),
  pr: z.coerce.number().int().positive(),
});

export function prStatusProbe(clientOf: ClientFactory) {
  return defineProbe<z.infer<typeof OptionsSchema>, GithubConfig>({
    schema: OptionsSchema,
    async run(ctx) {
      if (ctx.repoPath === undefined) throw new Error("github.pr-status needs a repository");
      const client = clientOf(ctx.env);
      const snap = withEffectiveCi(await client.getPr(ctx.repoPath, ctx.options.pr), ctx.config.merge.requiredChecks);
      const slug = await client.slugOf(ctx.repoPath);
      const repo = `${slug.owner}/${slug.repo}`;
      if (ctx.quest !== undefined) {
        ctx.quest.facts.set("pr.repo", repo);
        ctx.quest.facts.set("pr.ci", snap.ciState);
        ctx.quest.facts.set("pr.headSha", snap.headSha);
        ctx.quest.facts.set("pr.approved", snap.approved);
        ctx.quest.hint(snap.merged ? null : hintOf(snap));
      }
      return eventsFromSnapshot(repo, snap, ctx.config.merge.ciOptional);
    },
  });
}
