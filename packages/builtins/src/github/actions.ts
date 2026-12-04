import { type StepContext, type StepSignal, caps, defineAction, outcome, z } from "@arise/sdk";
import { ciGreen, withEffectiveCi } from "./checks.js";
import { type GithubConfig, GithubConfigSchema } from "./config.js";
import { REVIEW_CONTEXT } from "./client.js";
import { hintOf } from "./events.js";
import { decideMerge } from "./policy.js";
import { EVIDENCE_DIR, EVIDENCE_NOTES } from "../evidence.js";
import { readEvidence } from "./evidence.js";
import { type PrEvidence, prBody } from "./pr-body.js";
import type { ClientFactory, GithubClient, PrSnapshot } from "./types.js";

type Ctx<O> = StepContext<O, GithubConfig>;

const OpenPrSchema = z.strictObject({ check: z.string().default("arise/review") });
const MergeSchema = z.strictObject({});
const OpenPrOutputs = z.object({ number: z.number(), url: z.string(), repo: z.string() });
const MergeOutputs = z.object({ merged: z.boolean() });

function num(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

const VerifyResultsSchema = z.array(
  z.object({ name: z.string(), ok: z.boolean(), output: z.string().optional(), durationMs: z.number().optional() }),
);

async function collectEvidence(ctx: Ctx<unknown>, client: GithubClient): Promise<PrEvidence | undefined> {
  const repo = ctx.use(caps.repo);
  const found = await readEvidence(repo.dir());
  if (found.notes === "") return undefined;
  const parsed = VerifyResultsSchema.safeParse(ctx.facts.get("verify.results"));
  const urls = await client.uploadEvidence(repo.path(), ctx.quest.id, found.images);
  const images = found.images.flatMap((image, i) => {
    const url = urls[i];
    return url === undefined ? [] : [{ name: image.name, url }];
  });
  return { results: parsed.success ? parsed.data : [], notes: found.notes, images };
}

export function openPrAction(clientOf: ClientFactory) {
  return defineAction({
    id: "github.open-pr",
    options: OpenPrSchema,
    outputs: OpenPrOutputs,
    config: GithubConfigSchema,
    requires: [caps.repo, caps.human, caps.channels, caps.facts, caps.env],
    async run(ctx: Ctx<z.infer<typeof OpenPrSchema>>) {
      const client = clientOf((name) => ctx.use(caps.env).get(name));
      const repo = ctx.use(caps.repo);
      const human = ctx.use(caps.human);
      if (!(await repo.publish())) return outcome("halt");
      const q = ctx.quest;
      const branch = q.ref ?? "";
      const ahead = await repo.ahead();
      if (ahead === 0) {
        await human.block(`no changes produced on ${branch}; reply with guidance or /retry`);
        return outcome("halt");
      }
      const existing = str(ctx.facts.get("pr.url"));
      const existingNumber = num(ctx.facts.get("pr.number"));
      if (existing !== undefined && existingNumber !== undefined) {
        const known = str(ctx.facts.get("pr.repo")) ?? "";
        return outcome("success", existing, { number: existingNumber, url: existing, repo: known });
      }
      const evidence = await collectEvidence(ctx, client);
      if (evidence === undefined) {
        await human.block(`no test evidence in ${EVIDENCE_DIR}/${EVIDENCE_NOTES} on ${branch}; add it, then reply with guidance or /retry`);
        return outcome("halt");
      }
      const slug = await client.slugOf(repo.path());
      const plan = str(ctx.facts.get("plan.text")) ?? q.prompt;
      const pr = await client.openPr({
        repoPath: repo.path(),
        branch,
        base: repo.base(),
        title: q.title,
        body: prBody({ title: q.title, plan, questId: q.id, evidence }),
      });
      const sha = await repo.headSha();
      await client.setCheck(repo.path(), { sha, name: ctx.with.check, state: "success", summary: "review approved" });
      const full = `${slug.owner}/${slug.repo}`;
      ctx.use(caps.facts).set("pr.number", pr.number);
      ctx.use(caps.facts).set("pr.url", pr.url);
      ctx.use(caps.facts).set("pr.repo", full);
      ctx.use(caps.facts).set("pr.headSha", sha);
      ctx.use(caps.facts).set("pr.reviewedSha", sha);
      human.hint({ status: "pr_open", lane: "waiting" });
      await ctx.use(caps.channels).send({ kind: "info", title: "PR opened", text: pr.url });
      return outcome("success", pr.url, { number: pr.number, url: pr.url, repo: full });
    },
  });
}

async function merged(ctx: Ctx<unknown>, snap: PrSnapshot | undefined, detail: string) {
  ctx.use(caps.facts).set("pr.merged", true);
  ctx.use(caps.human).hint(null);
  await ctx.use(caps.channels).send({ kind: "quest.completed", text: "quest cleared" });
  return outcome("success", snap?.merged === true ? "already merged" : detail, { merged: true });
}

async function carryReview(ctx: Ctx<unknown>, client: GithubClient, snap: PrSnapshot): Promise<boolean> {
  if (snap.approved) return true;
  if (snap.changesRequested) return false;
  const reviewed = str(ctx.facts.get("pr.reviewedSha")) ?? "unknown";
  if (reviewed === snap.headSha) return false;
  await client.setCheck(ctx.use(caps.repo).path(), {
    sha: snap.headSha,
    name: REVIEW_CONTEXT,
    state: "success",
    summary: `review approved on ${reviewed.slice(0, 7)}, follow-up commits by the quest`,
  });
  ctx.use(caps.events).record("review_carried", `review approval carried from ${reviewed.slice(0, 7)} to ${snap.headSha.slice(0, 7)}`);
  return true;
}

export function mergeAction(clientOf: ClientFactory) {
  async function signal(ctx: Ctx<unknown>, s: StepSignal) {
    const number = num(ctx.facts.get("pr.number"));
    if (s.kind !== "decide" || s.choice !== "approve" || number === undefined) return { handled: false };
    await clientOf((name) => ctx.use(caps.env).get(name)).merge(ctx.use(caps.repo).path(), number);
    ctx.use(caps.facts).set("pr.merged", true);
    ctx.use(caps.human).hint(null);
    ctx.use(caps.events).record("approved", "merge approved by human");
    return { handled: true, status: "success" as const, detail: "approved by human", outputs: { merged: true } };
  }
  return defineAction({
    id: "github.merge",
    options: MergeSchema,
    outputs: MergeOutputs,
    config: GithubConfigSchema,
    requires: [caps.repo, caps.human, caps.channels, caps.events, caps.facts, caps.env],
    async run(ctx) {
      const number = num(ctx.facts.get("pr.number"));
      const human = ctx.use(caps.human);
      if (number === undefined) {
        await human.block("no pull request to merge");
        return outcome("halt");
      }
      const client = clientOf((name) => ctx.use(caps.env).get(name));
      const path = ctx.use(caps.repo).path();
      const snap = withEffectiveCi(await client.getPr(path, number), ctx.config.merge.requiredChecks);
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
      human.hint(hintOf({ ...snap, approved: reviewApproved }));
      if (!decision.allow) {
        const text = decision.reasons.join("; ");
        await human.needsHuman(text, ["approve", "reject", "stop"]);
        return outcome("halt", text);
      }
      await client.merge(path, number);
      return merged(ctx, undefined, "merged");
    },
    signal,
  });
}
