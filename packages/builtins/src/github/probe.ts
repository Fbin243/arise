import { defineWatcher, z } from "@arise/sdk";
import { withEffectiveCi } from "./checks.js";
import { GithubConfigSchema } from "./config.js";
import { hintOf, observeSnapshots } from "./events.js";
import type { ClientFactory } from "./types.js";

const OptionsSchema = z.object({
  repo: z.string().optional(),
  pr: z.coerce.number().int().positive(),
});

export function prStatusWatcher(clientOf: ClientFactory, observe = observeSnapshots()) {
  return defineWatcher({
    id: "github.pr-status",
    options: OptionsSchema,
    config: GithubConfigSchema,
    emits: ["github.checks.completed", "github.pr.merged"],
    every: "30s",
    async run(ctx) {
      if (ctx.repoPath === undefined) throw new Error("github.pr-status needs a repository");
      const config = ctx.config;
      if (config === undefined) throw new Error("github.pr-status needs config");
      const env = ctx.env ?? (() => undefined);
      const client = clientOf(env);
      const snap = withEffectiveCi(await client.getPr(ctx.repoPath, ctx.params.pr), config.merge.requiredChecks);
      const slug = await client.slugOf(ctx.repoPath);
      const repo = `${slug.owner}/${slug.repo}`;
      if (ctx.quest !== undefined) {
        ctx.quest.facts.set("pr.repo", repo);
        ctx.quest.facts.set("pr.ci", snap.ciState);
        ctx.quest.facts.set("pr.headSha", snap.headSha);
        ctx.quest.facts.set("pr.approved", snap.approved);
        ctx.quest.hint(snap.merged ? null : hintOf(snap));
      }
      const { events, state } = observe(repo, snap, config.merge.ciOptional, {
        saved: ctx.state["completion"],
        eventKeys: ctx.eventKeys,
        requiredChecks: config.merge.requiredChecks,
      });
      return { events, state: { ...ctx.state, completion: state } };
    },
  });
}
