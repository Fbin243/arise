import { required } from "./required.js";
import type { AriseConfig } from "./config.js";
import { checkBudget } from "./budget.js";
import { decideMerge } from "./merge-policy.js";
import { finalizePrompt, parsePlanReply, planningPrompt, type PlanReply } from "./plan-protocol.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Ports } from "./ports.js";
import type { QuestRow, Store } from "./store.js";

export interface PipelineDeps {
  store: Store;
  life: Lifecycle;
  ports: Ports;
  config: AriseConfig;
  stopFileExists: () => boolean;
}

function startOfDay(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export class Pipeline {
  constructor(private readonly d: PipelineDeps) {}

  private guard(questId: string): string | null {
    const q = this.d.store.mustQuest(questId);
    const v = checkBudget(
      {
        questCostUsd: this.d.store.costOfQuest(questId),
        dayCostUsd: this.d.store.costSince(startOfDay()),
        questMinutes: q.started_at !== null ? (Date.now() - q.started_at) / 60000 : 0,
        fixLoops: q.fix_loops,
        stopFilePresent: this.d.stopFileExists(),
      },
      this.d.config.limits,
    );
    return v.ok ? null : v.reason;
  }

  private sessionFor(name: string, access: string, q: QuestRow): string | undefined {
    if (access === "worktree-write") return q.session_id ?? undefined;
    if (name === "bellion") return q.plan_session_id ?? undefined;
    return undefined;
  }

  private async agent(questId: string, name: string, prompt: string): Promise<string> {
    const { store, life, ports, config } = this.d;
    const q = store.mustQuest(questId);
    const a = config.agents[name];
    if (!a) throw new Error(`unknown agent ${name}`);
    life.setActivity(questId, "active");
    const sessionId = this.sessionFor(name, a.access, q);
    const res = await ports.runtime.runAgent({
      questId,
      directory: required(q.worktree, "worktree"),
      agent: name,
      model: a.model,
      prompt,
      sessionId,
    });
    if (a.access === "worktree-write") life.setSession(questId, res.sessionId);
    if (name === "bellion") life.setPlanSession(questId, res.sessionId);
    life.recordCost(questId, name, res.costUsd, res.tokens);
    life.event(questId, `agent:${name}`, res.text.slice(0, 500));
    life.setActivity(questId, res.needsInput ? "waiting_input" : "idle");
    if (res.needsInput) life.needsHuman(questId, `${name} needs input`);
    return res.text;
  }

  async run(questId: string): Promise<void> {
    const { store, life, ports, config } = this.d;
    try {
      const q = store.mustQuest(questId);
      const repo = store.mustRepo(q.repo_id);
      const approved = q.plan_state === "approved";
      if (!approved) life.setStage(questId, "planning");
      const dir = q.worktree ?? (await ports.workspace.create(repo.path, required(q.branch, "branch"), config.merge.baseBranch));
      if (q.worktree === null) life.setWorkspace(questId, dir);

      const plan = approved ? required(q.plan_text, "plan") : await this.planPhase(questId);
      if (plan === null) return;
      if (this.bail(questId)) return;

      life.setStage(questId, "implementing");
      await this.agent(questId, "igris", `Implement this plan in the worktree.\n\n${plan}`);
      await ports.workspace.commitAll(dir, `quest: ${q.title}`);
      if (this.bail(questId)) return;

      const ok = await this.verifyLoop(questId, dir);
      if (!ok) return;

      life.setStage(questId, "reviewing");
      for (;;) {
        const diff = await ports.workspace.diffText(dir, config.merge.baseBranch);
        const verdict = await this.agent(
          questId,
          "tusk",
          `Review this diff. Reply "VERDICT: APPROVE" or "VERDICT: CHANGES" with reasons.\n\n${diff}`,
        );
        if (/VERDICT:\s*APPROVE/i.test(verdict)) break;
        const loops = life.bumpFixLoop(questId);
        if (loops > config.limits.maxFixLoops) {
          life.needsHuman(questId, "review loop limit exceeded");
          return;
        }
        await this.agent(questId, "igris", `Address review feedback:\n${verdict}`);
        await ports.workspace.commitAll(dir, `quest: address review`);
        if (this.bail(questId)) return;
      }
      life.event(questId, "review_approved", "tusk approved");

      const rb = await ports.workspace.rebase(dir, config.merge.baseBranch);
      if (!rb.ok) {
        life.needsHuman(questId, "rebase conflict");
        return;
      }
      await ports.workspace.push(dir, required(store.mustQuest(questId).branch, "branch"));
      life.markPushed(questId);
      const fresh = store.mustQuest(questId);
      const pr = await ports.vcs.openPr({
        repoPath: repo.path,
        branch: required(fresh.branch, "branch"),
        base: config.merge.baseBranch,
        title: fresh.title,
        body: `Quest ${questId}\n\n${plan.slice(0, 6000)}`,
      });
      const sha = await ports.workspace.headSha(dir);
      await ports.vcs.setCheck(repo.path, sha, "arise/review", "success", "tusk approved");
      life.recordPr(questId, {
        number: pr.number,
        url: pr.url,
        draft: false,
        ciState: "pending",
        changesRequested: false,
        conflict: false,
        approved: true,
        reviewPending: false,
        headSha: sha,
        merged: false,
        files: [],
      });
      life.setStage(questId, "ci_wait");
      await ports.notifier.notify({ questId, kind: "pr_opened", text: pr.url });
      await this.advance(questId);
    } catch (e) {
      life.needsHuman(questId, `error: ${(e as Error).message}`);
    }
  }

  private mode(questId: string): "grill" | "direct" | "auto" {
    const q = this.d.store.mustQuest(questId);
    const m = q.plan_mode ?? this.d.config.plan.mode;
    return m === "grill" || m === "direct" ? m : "auto";
  }

  private async bellionTurn(questId: string, prompt: string): Promise<Exclude<PlanReply, { kind: "research" }>> {
    const { config } = this.d;
    let reply: PlanReply = parsePlanReply(await this.agent(questId, "bellion", prompt));
    for (let round = 0; round < 2 && reply.kind === "research" && config.agents.jima !== undefined; round++) {
      const findings = await this.agent(questId, "jima", reply.asks.join("\n"));
      reply = parsePlanReply(await this.agent(questId, "bellion", `Research findings:\n${findings}\n\nContinue with Form 1 or Form 2.`));
    }
    return reply.kind === "research" ? { kind: "plan", body: reply.asks.join("\n") } : reply;
  }

  private async planPhase(questId: string): Promise<string | null> {
    const { store, life, ports, config } = this.d;
    const q = store.mustQuest(questId);
    const mode = this.mode(questId);
    const prompt =
      q.plan_state === "answered" || q.plan_state === "revising" ? required(q.plan_input, "plan input") : planningPrompt(mode, q.prompt);
    let reply = await this.bellionTurn(questId, prompt);
    if (this.bail(questId)) return null;
    if (reply.kind === "questions" && (mode === "direct" || q.question_rounds >= config.plan.maxQuestionRounds)) {
      reply = await this.bellionTurn(questId, finalizePrompt());
      if (this.bail(questId)) return null;
    }
    if (reply.kind === "questions") {
      life.awaitPlan(questId, "asking", reply.body);
      await ports.notifier.notify({ questId, kind: "plan_questions", text: reply.body, actions: ["accept", "stop"] });
      return null;
    }
    if (mode === "direct") {
      life.event(questId, "plan_ready", reply.body);
      return reply.body;
    }
    life.awaitPlan(questId, "approval", reply.body);
    await ports.notifier.notify({ questId, kind: "plan_ready", text: reply.body, actions: ["approve", "reject", "stop"] });
    return null;
  }

  private bail(questId: string): boolean {
    const reason = this.guard(questId);
    if (!reason) return false;
    this.d.life.needsHuman(questId, reason);
    return true;
  }

  private async verifyLoop(questId: string, dir: string): Promise<boolean> {
    const { life, ports, config } = this.d;
    life.setStage(questId, "verifying");
    for (;;) {
      const r = await ports.verify.run(dir, config.verify.commands);
      life.recordVerify(questId, r.ok, r.summary);
      if (r.ok) return true;
      const loops = life.bumpFixLoop(questId);
      if (loops > config.limits.maxFixLoops) {
        life.needsHuman(questId, "verify failed after max fix loops");
        return false;
      }
      await this.agent(questId, "igris", `Verification failed. Fix:\n${r.summary}`);
      await ports.workspace.commitAll(dir, `quest: fix verify`);
      if (this.bail(questId)) return false;
    }
  }

  async advance(questId: string): Promise<void> {
    const { store, life, ports, config } = this.d;
    const q = store.quest(questId);
    const pr = store.pr(questId);
    if (!q || !pr || q.merged || q.terminated || q.needs_human) return;
    const repo = store.mustRepo(q.repo_id);
    try {
      for (const target of ["beru", "igris"]) {
        const body = life.drainMessages(questId, target);
        if (!body) continue;
        const loops = life.bumpFixLoop(questId);
        if (loops > config.limits.maxFixLoops) {
          life.needsHuman(questId, "fix loop limit exceeded");
          return;
        }
        if (this.bail(questId)) return;
        await this.agent(questId, target, body);
        await ports.workspace.commitAll(required(q.worktree, "worktree"), `quest: ${target} fix`);
        const rb = await ports.workspace.rebase(required(q.worktree, "worktree"), config.merge.baseBranch);
        if (!rb.ok) {
          life.needsHuman(questId, "rebase conflict");
          return;
        }
        await ports.workspace.push(required(q.worktree, "worktree"), required(q.branch, "branch"));
        return;
      }
      const snap = await ports.vcs.getPr(repo.path, pr.number);
      life.recordPr(questId, snap);
      if (snap.merged) return;
      if (snap.ciState !== "success" && !(snap.ciState === "none" && config.merge.ciOptional)) return;
      const latest = store.mustPr(questId);
      const lastVerify = store.db
        .prepare("SELECT ok FROM verify_runs WHERE quest_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
        .get(questId) as { ok: number } | undefined;
      const decision = decideMerge(
        { ciGreen: true, reviewApproved: Boolean(latest.approved), verifyPassed: Boolean(lastVerify?.ok), changedFiles: snap.files },
        config.merge,
      );
      if (!decision.allow) {
        life.needsHuman(questId, decision.reasons.join("; "));
        await ports.notifier.notify({
          questId,
          kind: "needs_human",
          text: decision.reasons.join("; "),
          actions: ["approve", "reject", "stop"],
        });
        return;
      }
      life.setStage(questId, "merging");
      await ports.vcs.merge(repo.path, pr.number);
      life.markMerged(questId);
      await ports.notifier.notify({ questId, kind: "cleared", text: "quest cleared" });
    } catch (e) {
      life.needsHuman(questId, `error: ${(e as Error).message}`);
    }
  }

  async approveMerge(questId: string): Promise<void> {
    const { store, life, ports } = this.d;
    const q = store.mustQuest(questId);
    const pr = store.pr(questId);
    if (!pr) throw new Error("no PR");
    life.resolveHuman(questId);
    await ports.vcs.merge(store.mustRepo(q.repo_id).path, pr.number);
    life.markMerged(questId);
  }

  async postMergeFailed(questId: string, reason: string): Promise<void> {
    const { store, life, ports, config } = this.d;
    const q = store.mustQuest(questId);
    const pr = store.pr(questId);
    if (!pr || !config.postMerge.revertOnDeployFailure) return;
    const r = await ports.vcs.openRevertPr(store.mustRepo(q.repo_id).path, pr.number, reason);
    life.event(questId, "post_merge_failed", `${reason}; revert ${r.url}`);
    await ports.notifier.notify({ questId, kind: "post_merge_failed", text: `${reason}\n${r.url}`, actions: ["approve", "reject"] });
  }
}
