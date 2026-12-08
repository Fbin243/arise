import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { MaintenanceGate } from "../app/maintenance.js";
import {
  Journal,
  type JournalEvent,
  type Projection,
  journalDir,
  listOperations,
  project,
  readEvents,
  unfinishedOperation,
} from "./journal.js";
import type { Pinned } from "./inspection.js";
import { planPath, readPlan, writePlan } from "./plan.js";
import { registryProblems } from "./readiness.js";
import type { UpgradeService } from "./service.js";
import { runSmoke, stageCandidate, StageError } from "./stage.js";
import { binaryStamp, cleanupStaging, keepOldCopy } from "./swap.js";
import { ownedTree, removeOwnedTree } from "./safe-tree.js";
import type { Plan } from "./worker-types.js";
import type { QuestService } from "../app/quest-service.js";
import { join } from "node:path";

export interface ApplyRequest {
  inspectionToken: string;
  confirm: string;
  idempotencyKey: string;
}

export type ApplyResult =
  | { ok: true; operationId: string; reused: boolean }
  | { ok: false; status: 403 | 409 | 422 | 502 | 503; code: string; message: string };

export interface CoordinatorDeps {
  home: string;
  apiBase: string;
  service: UpgradeService;
  engine: QuestService;
  gate: MaintenanceGate;
  enabled: boolean;
  drainMs: number;
  readinessMs: number;
  windowMs: number;
  stopWaitMs: number;
  spawnWorker: (oldCopy: string, planFile: string) => void | Promise<void>;
  handoff: () => void;
  report: (error: unknown) => void;
  smoke?: typeof runSmoke;
  now?: () => number;
  keepOperations?: number;
  workerWaitMs?: number;
  deferDrain?: (run: () => void) => void;
}

const PRE_DRAIN: readonly string[] = ["inspected", "staged", "worker-ready", "draining"];

const LABELS: Record<string, string> = {
  empty: "preparing",
  inspected: "preparing",
  staged: "preparing",
  "worker-ready": "preparing",
  draining: "draining",
  drained: "stopping",
  stopped: "backing-up",
  "backed-up": "installing",
  swapped: "starting",
  "candidate-started": "validating",
  validating: "validating",
  committing: "committing",
  resuming: "committing",
  committed: "done",
  aborted: "cancelled",
  "rolling-back": "rolling-back",
  "data-restored": "rolling-back",
  "binary-restored": "rolling-back",
  "rolled-back": "rolled-back",
  "recovery-required": "recovery-required",
};

export interface OperationView {
  id: string;
  display: string;
  state: string;
  outcome: Projection["outcome"];
  error: Projection["error"];
  warnings: string[];
  seq: number;
  target: Record<string, unknown> | null;
  guidance: string | null;
}

function refuse(status: 403 | 409 | 422 | 502 | 503, code: string, message: string): ApplyResult {
  return { ok: false, status, code, message };
}

export class UpgradeCoordinator {
  private applying = false;

  constructor(private readonly d: CoordinatorDeps) {}

  private journal(id: string): Journal {
    return new Journal(journalDir(this.d.home, id), this.d.now);
  }

  findByKey(key: string): string | undefined {
    for (const id of listOperations(this.d.home)) {
      const first = this.journal(id).first();
      if (first?.type === "inspected" && first.data["key"] === key) return id;
    }
    return undefined;
  }

  private blocked(): ApplyResult | undefined {
    if (!this.d.enabled) return refuse(403, "upgrade-disabled", "upgrades are disabled by server policy for this host");
    const open = unfinishedOperation(this.d.home);
    if (open?.projection.outcome === "recovery-required") {
      return refuse(409, "recovery-required", `operation ${open.id} needs recovery before another upgrade can start`);
    }
    if (open !== undefined || this.d.gate.active) return refuse(409, "busy", "another upgrade is in progress");
    return undefined;
  }

  async apply(request: ApplyRequest): Promise<ApplyResult> {
    if (this.applying) return refuse(409, "busy", "another upgrade request is being prepared");
    this.applying = true;
    try {
      return await this.prepare(request);
    } finally {
      this.applying = false;
    }
  }

  private async prepare(request: ApplyRequest): Promise<ApplyResult> {
    const installation = this.d.service.options.identity().installation;
    if (installation.kind === "desktop-sidecar" || installation.applyMechanism === "desktop") {
      return refuse(422, "desktop-owned", "desktop updates must be applied by the owning shell, never by the standalone coordinator");
    }
    const earlier = this.findByKey(request.idempotencyKey);
    if (earlier !== undefined) {
      const first = this.journal(earlier).events()[0];
      if (first?.data["digest"] !== request.confirm) return refuse(409, "idempotency-conflict", "this key was used for a different review");
      return { ok: true, operationId: earlier, reused: true };
    }
    const blocked = this.blocked();
    if (blocked !== undefined) return blocked;
    const pinned = this.d.service.inspections.take(request.inspectionToken);
    if (pinned === undefined) return refuse(409, "stale-inspection", "this review has expired or was already used; inspect again");
    if (request.confirm !== pinned.view.digest)
      return refuse(409, "confirm-mismatch", "the confirmation does not match the reviewed digest");
    const stale = await this.revalidate(pinned);
    if (stale !== undefined) return stale;
    return await this.launch(pinned, request.idempotencyKey);
  }

  private async revalidate(pinned: Pinned): Promise<ApplyResult | undefined> {
    const catalog = await this.d.service.catalog.revalidate();
    if (!catalog.ok || catalog.stale) return refuse(503, "release-unavailable", "the release catalog could not be revalidated online");
    const fresh = await this.d.service.resolve(pinned.view.target?.version, pinned.view.channel, pinned.newerOnly);
    if (fresh.pinned === undefined || fresh.view.digest !== pinned.view.digest || !fresh.view.canApply) {
      return refuse(409, "stale-inspection", "release, installation or configuration changed since the review; inspect again");
    }
    return undefined;
  }

  private async launch(pinned: Pinned, key: string): Promise<ApplyResult> {
    const id = randomUUID();
    const journal = this.journal(id);
    journal.append("inspected", {
      key,
      target: pinned.view.target?.version ?? "",
      buildId: pinned.asset.buildId,
      digest: pinned.view.digest,
    });
    const dest = this.d.service.options.identity().installation.destination;
    if (dest === null) return this.fail(journal, "unsupported-installation", "no destination", 422);
    let candidate: string;
    try {
      candidate = await this.stage(pinned, dest, id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "candidate staging failed";
      return this.fail(journal, error instanceof StageError ? error.code : "stage-failed", message, 422);
    }
    if (journal.projection().outcome !== null) {
      this.cleanup(dest, id);
      return refuse(409, "cancelled", "the upgrade was cancelled before staging finished");
    }
    if (this.d.service.fingerprint() !== pinned.fingerprint) {
      this.cleanup(dest, id);
      return this.fail(journal, "stale-inspection", "installation or configuration changed while staging; inspect again", 409);
    }
    try {
      const plan = this.plan(pinned, id, dest, candidate);
      journal.append("staged", { candidate });
      return await this.handoff(journal, plan);
    } catch (error) {
      this.cleanup(dest, id);
      this.d.report(error);
      return this.fail(journal, "handoff-failed", "the upgrade could not be handed to its worker", 502);
    }
  }

  private cleanup(dest: string, id: string): void {
    cleanupStaging(dest, id);
  }

  private async stage(pinned: Pinned, dest: string, id: string): Promise<string> {
    const stagedFile = await stageCandidate({
      source: this.d.service.source,
      assets: pinned.release.assets,
      asset: pinned.asset,
      version: pinned.release.version,
      dest,
      id,
      smoke: this.d.smoke ?? runSmoke,
    });
    return stagedFile.candidate;
  }

  private plan(pinned: Pinned, id: string, dest: string, candidate: string): Plan {
    const identity = this.d.service.options.identity();
    const oldCopy = join(journalDir(this.d.home, id), "arise.old");
    keepOldCopy(dest, oldCopy);
    return {
      id,
      home: this.d.home,
      dest,
      candidate,
      oldCopy,
      stamp: binaryStamp(dest),
      target: { version: pinned.release.version, buildId: pinned.asset.buildId, schemaIndex: pinned.manifest.schemaIndex },
      current: { version: identity.productVersion, buildId: identity.buildId, schemaIndex: identity.schemaIndex },
      baseline: registryProblems(this.d.engine),
      nonce: randomBytes(24).toString("hex"),
      apiBase: this.d.apiBase,
      handoffMs: this.d.drainMs + 60_000,
      stopWaitMs: this.d.stopWaitMs,
      readinessMs: this.d.readinessMs,
      windowMs: this.d.windowMs,
    };
  }

  private async handoff(journal: Journal, plan: Plan): Promise<ApplyResult> {
    const file = writePlan(plan);
    await this.d.spawnWorker(plan.oldCopy, file);
    const ready = await this.waitFor(journal, "worker-ready", this.d.workerWaitMs ?? 10_000);
    if (!ready) {
      this.cleanup(plan.dest, plan.id);
      if (journal.projection().outcome !== null) return refuse(409, "cancelled", "the upgrade was cancelled before handoff");
      return this.fail(journal, "worker-unavailable", "the upgrade worker did not start", 502);
    }
    if (!this.d.gate.begin(plan.id)) {
      this.cleanup(plan.dest, plan.id);
      return this.fail(journal, "busy", "the daemon is already in maintenance", 409);
    }
    journal.append("draining", { drainMs: this.d.drainMs });
    this.pruneOld(plan.id);
    const run = () => {
      if (journal.projection().outcome === null) this.drain(journal, plan);
    };
    if (this.d.deferDrain === undefined) run();
    else this.d.deferDrain(run);
    return { ok: true, operationId: plan.id, reused: false };
  }

  private fail(journal: Journal, code: string, message: string, status: 409 | 422 | 502): ApplyResult {
    journal.append("aborted", { code, message });
    return refuse(status, code, message);
  }

  private async waitFor(journal: Journal, type: JournalEvent["type"], within: number): Promise<boolean> {
    const deadline = Date.now() + within;
    while (Date.now() < deadline) {
      if (journal.projection().outcome !== null) return false;
      if (journal.projection().has(type)) return true;
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
    return journal.projection().has(type);
  }

  private drain(journal: Journal, plan: Plan): void {
    this.d.gate
      .drain(plan.id, this.d.drainMs)
      .then(async (result) => {
        if (this.d.gate.operation !== plan.id || journal.projection().has("aborted")) {
          this.cleanup(plan.dest, plan.id);
          return;
        }
        if (!result.drained) {
          journal.append("aborted", { code: "drain-timeout", message: "running work did not finish in time", activity: result.activity });
          await this.d.gate.releaseAsync(plan.id);
          this.cleanup(plan.dest, plan.id);
          return;
        }
        journal.append("drained");
        this.d.handoff();
      })
      .catch(async (error: unknown) => {
        this.d.report(error);
        if (!journal.projection().has("drained") && journal.projection().outcome === null) {
          journal.append("aborted", { code: "drain-failed", message: "running work could not be drained safely" });
          try {
            await this.d.gate.releaseAsync(plan.id);
          } catch (resumeError) {
            this.d.report(resumeError);
            journal.append("recovery-required", {
              code: "resume-failed",
              message: "maintenance could not safely resume",
              guidance: "keep the daemon in maintenance and inspect failed producer acknowledgements",
            });
          }
          this.cleanup(plan.dest, plan.id);
        } else if (journal.projection().outcome === null || this.d.gate.operation === plan.id) {
          journal.append("recovery-required", {
            code: "handoff-failed",
            message: "the daemon could not stop after draining",
            guidance: "keep the daemon in maintenance and inspect the operation journal before recovery",
          });
        }
      });
  }

  cancel(id: string): { ok: true } | { ok: false; status: 404 | 409; message: string } {
    const result = this.markCancelled(id);
    if (result.ok) {
      this.d.gate.release(id);
      this.cleanupCancelled(id);
    }
    return result;
  }

  async cancelAsync(id: string): Promise<{ ok: true } | { ok: false; status: 404 | 409; message: string }> {
    const result = this.markCancelled(id);
    if (!result.ok) return result;
    try {
      await this.d.gate.releaseAsync(id);
      this.cleanupCancelled(id);
      return result;
    } catch (error) {
      this.d.report(error);
      this.journal(id).append("recovery-required", {
        code: "resume-failed",
        message: "producer restart could not be acknowledged",
        guidance: "maintenance remains held; inspect producer failures before resuming",
      });
      return { ok: false, status: 409, message: "maintenance could not safely resume" };
    }
  }

  private cleanupCancelled(id: string): void {
    const file = planPath(this.d.home, id);
    if (!existsSync(file)) return;
    const plan = readPlan(file);
    this.cleanup(plan.dest, id);
  }

  private markCancelled(id: string): { ok: true } | { ok: false; status: 404 | 409; message: string } {
    const events = readEvents(journalDir(this.d.home, id));
    if (events.length === 0) return { ok: false, status: 404, message: "unknown operation" };
    const p = project(events);
    if (p.outcome !== null || !PRE_DRAIN.includes(p.state) || p.has("drained")) {
      return {
        ok: false,
        status: 409,
        message: "this upgrade is past the point where it can be cancelled; wait for it to finish or roll back",
      };
    }
    this.journal(id).append("aborted", { code: "cancelled", message: "cancelled by the operator" });
    return { ok: true };
  }

  operation(id: string): OperationView | undefined {
    const journal = this.journal(id);
    const p = journal.projection();
    if (p.seq === 0) return undefined;
    const first = journal.first();
    const guidance = p.outcome === "recovery-required" ? String(p.last("recovery-required")?.["guidance"] ?? "") : null;
    return {
      id,
      display: LABELS[p.state] ?? p.state,
      state: p.state,
      outcome: p.outcome,
      error: p.error,
      warnings: p.warnings,
      seq: p.seq,
      target: { version: String(first?.data["target"] ?? ""), buildId: String(first?.data["buildId"] ?? "") },
      guidance: guidance === "" ? null : guidance,
    };
  }

  events(id: string, after: number, limit = 500): { events: JournalEvent[]; gap: boolean } | undefined {
    const journal = this.journal(id);
    if (journal.projection().seq === 0) return undefined;
    return journal.replay(after, limit);
  }

  private pruneOld(current: string): void {
    const keep = this.d.keepOperations ?? 20;
    const ids = listOperations(this.d.home).filter((id) => id !== current);
    for (const id of ids.slice(0, Math.max(0, ids.length - keep))) {
      const outcome = project(readEvents(journalDir(this.d.home, id))).outcome;
      if (outcome !== null && outcome !== "recovery-required") {
        const tree = ownedTree(join(this.d.home, "state", "upgrades"), id, "journal", id);
        if (tree !== undefined) removeOwnedTree(tree);
      }
    }
  }
}
