import { z } from "zod";
import type { AriseConfig } from "../config.js";
import type { PrSnapshot } from "../ports.js";
import type { Step, Watcher } from "../registry/schemas.js";
import type { QuestOps } from "./context.js";

export interface WatcherEvent {
  target: string;
  body: string;
  key: string;
}

export interface WatcherPoll {
  fired: boolean;
  detail: string;
  failed?: boolean;
  events?: WatcherEvent[];
}

export interface WatcherContext {
  ops: QuestOps;
  step: Step | undefined;
  watcher: Watcher;
  pr(): Promise<PrSnapshot | undefined>;
}

export interface WatcherKind {
  id: string;
  description: string;
  needsPr: boolean;
  schema: z.ZodTypeAny;
  validate(options: unknown): string[];
  poll(ctx: WatcherContext, options: unknown): Promise<WatcherPoll>;
}

export interface WatcherKindDef<O> {
  id: string;
  description: string;
  needsPr: boolean;
  schema: z.ZodType<O, z.ZodTypeDef, unknown>;
  poll(ctx: WatcherContext, options: O): Promise<WatcherPoll>;
}

export function defineWatcherKind<O>(def: WatcherKindDef<O>): WatcherKind {
  return {
    id: def.id,
    description: def.description,
    needsPr: def.needsPr,
    schema: def.schema,
    validate(options) {
      const r = def.schema.safeParse(options);
      return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`);
    },
    poll(ctx, options) {
      return def.poll(ctx, def.schema.parse(options));
    },
  };
}

export function ciGreen(snap: PrSnapshot, config: AriseConfig, optional?: boolean): boolean {
  return snap.ciState === "success" || (snap.ciState === "none" && (optional ?? config.merge.ciOptional));
}

const noPr: WatcherPoll = { fired: false, detail: "no pull request" };

const prStatus = defineWatcherKind({
  id: "vcs.pr",
  description: "Pull request CI state; fires when CI is green. Nudges come from the recorded PR snapshot.",
  needsPr: true,
  schema: z.object({}).passthrough(),
  async poll(ctx) {
    const snap = await ctx.pr();
    if (!snap) return noPr;
    return { fired: ciGreen(snap, ctx.ops.d.config), detail: snap.ciState };
  },
});

const ciStatus = defineWatcherKind({
  id: "vcs.ci",
  description: "CI checks of the pull request head; fires when green, nudges the target bot when red.",
  needsPr: true,
  schema: z.object({ target: z.string().default("ci-fixer"), optional: z.boolean().optional() }),
  async poll(ctx, o) {
    const snap = await ctx.pr();
    if (!snap) return noPr;
    const events =
      snap.ciState === "failure"
        ? [{ target: o.target, body: `CI failed on ${snap.headSha}. Fix it and push.`, key: `ci:${snap.headSha}` }]
        : [];
    return { fired: ciGreen(snap, ctx.ops.d.config, o.optional), detail: `ci ${snap.ciState}`, events };
  },
});

const reviewComments = defineWatcherKind({
  id: "vcs.review",
  description: "Review state of the pull request; nudges the target bot on requested changes or conflicts.",
  needsPr: true,
  schema: z.object({ target: z.string().default("implementer"), block: z.boolean().default(false) }),
  async poll(ctx, o) {
    const snap = await ctx.pr();
    if (!snap) return noPr;
    const events: WatcherEvent[] = [];
    if (snap.changesRequested)
      events.push({
        target: o.target,
        body: `Changes requested on PR #${snap.number}. Address review comments.`,
        key: `review:${snap.headSha}`,
      });
    if (snap.conflict)
      events.push({
        target: o.target,
        body: `PR #${snap.number} has merge conflicts with base. Resolve.`,
        key: `conflict:${snap.headSha}`,
      });
    const open = snap.changesRequested || snap.conflict;
    return { fired: o.block ? !open : true, detail: open ? "changes requested" : "no open review feedback", events };
  },
});

const prMerged = defineWatcherKind({
  id: "vcs.merged",
  description: "Fires once the pull request is merged.",
  needsPr: true,
  schema: z.object({}).passthrough(),
  async poll(ctx) {
    const snap = await ctx.pr();
    if (!snap) return noPr;
    return { fired: snap.merged, detail: snap.merged ? "merged" : "open" };
  },
});

const deploymentStatus = defineWatcherKind({
  id: "vcs.deployment",
  description: "Latest deployment status for a ref; fires on success, fails on failure.",
  needsPr: false,
  schema: z.object({ environment: z.string().optional(), ref: z.string().default("head") }),
  async poll(ctx, o) {
    const vcs = ctx.ops.d.ports.vcs;
    if (vcs.deployment === undefined) return { fired: false, detail: "vcs adapter has no deployment support" };
    let ref = o.ref;
    if (ref === "head") {
      const snap = await ctx.pr();
      if (!snap) return noPr;
      ref = snap.headSha;
    }
    const d = await vcs.deployment(ctx.ops.repoPath(), ref, o.environment);
    const detail = `deployment ${d.environment || "any"} ${d.state}${d.description ? `: ${d.description}` : ""}`;
    return { fired: d.state === "success", failed: d.state === "failure", detail };
  },
});

export const BUILTIN_WATCHER_KINDS: readonly WatcherKind[] = [prStatus, ciStatus, reviewComments, prMerged, deploymentStatus];
