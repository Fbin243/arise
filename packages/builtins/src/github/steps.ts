import { type StepContext, type StepSignal, defineStep, outcome, z } from "@arise/sdk";
import { ciGreen, withEffectiveCi } from "./checks.js";
import type { GithubConfig } from "./config.js";
import { REVIEW_CONTEXT } from "./client.js";
import { hintOf } from "./events.js";
import { decideMerge } from "./policy.js";
import { prBody } from "./pr-body.js";
import type { ClientFactory, GithubClient, PrSnapshot } from "./types.js";

type Ctx<O> = StepContext<O, GithubConfig>;

const OpenPrSchema = z.object({ check: z.string().default("arise/review") });
const MergeSchema = z.object({});

function num(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export function openPrStep(clientOf: ClientFactory) {
  return defineStep<z.infer<typeof OpenPrSchema>, GithubConfig>({
    schema: OpenPrSchema,
    async run(ctx: Ctx<z.infer<typeof OpenPrSchema>>) {
      const client = clientOf(ctx.env);
      if (!(await ctx.rebaseAndPush())) return outcome("halt");
      const q = ctx.quest();
      const branch = q.branch ?? "";
      const ahead = await ctx.ports.workspace.commitsAhead(ctx.dir(), ctx.baseBranch);
      if (ahead === 0) {
        await ctx.block(`no changes produced on ${branch}; reply with guidance or /retry`);
        return outcome("halt");
      }
      const existing = str(ctx.facts.get("pr.url"));
      if (existing !== undefined && num(ctx.facts.get("pr.number")) !== undefined) return outcome("success", existing);
      const slug = await client.slugOf(ctx.repoPath());
      const plan = str(ctx.facts.get("plan.text")) ?? q.prompt;
      const pr = await client.openPr({
        repoPath: ctx.repoPath(),
        branch,
        base: ctx.baseBranch,
        title: q.title,
        body: prBody(q.title, plan, q.id),
      });
      const sha = await ctx.ports.workspace.headSha(ctx.dir());
      await client.setCheck(ctx.repoPath(), sha, ctx.options.check, "success", "review approved");
      ctx.facts.set("pr.number", pr.number);
      ctx.facts.set("pr.url", pr.url);
      ctx.facts.set("pr.repo", `${slug.owner}/${slug.repo}`);
      ctx.facts.set("pr.headSha", sha);
      ctx.facts.set("pr.reviewedSha", sha);
      ctx.hint({ status: "pr_open", lane: "waiting" });
      await ctx.notify({ kind: "info", title: "PR opened", text: pr.url });
      return outcome("success", pr.url);
    },
  });
}

async function merged(ctx: Ctx<unknown>, snap: PrSnapshot | undefined, detail: string) {
  ctx.facts.set("pr.merged", true);
  ctx.hint(null);
  await ctx.notify({ kind: "cleared", text: "quest cleared" });
  return outcome("success", snap?.merged === true ? "already merged" : detail);
}

async function carryReview(ctx: Ctx<unknown>, client: GithubClient, snap: PrSnapshot): Promise<boolean> {
  if (snap.approved) return true;
  if (snap.changesRequested) return false;
  const reviewed = str(ctx.facts.get("pr.reviewedSha")) ?? "unknown";
  if (reviewed === snap.headSha) return false;
  await client.setCheck(
    ctx.repoPath(),
    snap.headSha,
    REVIEW_CONTEXT,
    "success",
    `review approved on ${reviewed.slice(0, 7)}, follow-up commits by the quest`,
  );
  ctx.event("review_carried", `review approval carried from ${reviewed.slice(0, 7)} to ${snap.headSha.slice(0, 7)}`);
  return true;
}

export function mergeStep(clientOf: ClientFactory) {
  async function signal(ctx: Ctx<unknown>, s: StepSignal) {
    const number = num(ctx.facts.get("pr.number"));
    if (s.kind !== "decide" || s.choice !== "approve" || number === undefined) return { handled: false };
    await clientOf(ctx.env).merge(ctx.repoPath(), number);
    ctx.facts.set("pr.merged", true);
    ctx.hint(null);
    ctx.event("approved", "merge approved by human");
    return { handled: true, status: "success" as const, detail: "approved by human" };
  }
  return defineStep<z.infer<typeof MergeSchema>, GithubConfig>({
    schema: MergeSchema,
    async run(ctx) {
      const number = num(ctx.facts.get("pr.number"));
      if (number === undefined) {
        await ctx.block("no pull request to merge");
        return outcome("halt");
      }
      const client = clientOf(ctx.env);
      const snap = withEffectiveCi(await client.getPr(ctx.repoPath(), number), ctx.config.merge.requiredChecks);
      if (snap.merged) return merged(ctx, snap, "merged");
      const reviewApproved = await carryReview(ctx, client, snap);
      const decision = decideMerge(
        {
          ciGreen: ciGreen(snap.ciState, ctx.config.merge.ciOptional, ctx.config.merge.requiredChecks),
          reviewApproved,
          changesRequested: snap.changesRequested,
          verifyPassed: ctx.facts.get("verify.ok") === true,
          changedFiles: snap.files,
        },
        ctx.config.merge,
      );
      ctx.hint(hintOf({ ...snap, approved: reviewApproved }));
      if (!decision.allow) {
        const text = decision.reasons.join("; ");
        await ctx.needsHuman(text, ["approve", "reject", "stop"]);
        return outcome("halt", text);
      }
      await client.merge(ctx.repoPath(), number);
      return merged(ctx, undefined, "merged");
    },
    signal,
  });
}
