import { type Finding, scanQuests } from "@arise/core";
import { ignoreFailure } from "@arise/sdk/ports";
import { type CheckStatus, type DoctorContext, type DoctorReport, runDoctor } from "./doctor.js";
import type { Engine } from "./engine.js";

export interface WatchdogSummary {
  findings: number;
  advanced: number;
  watchers: number;
  doctor: CheckStatus;
}

const MINUTE = 60_000;

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class Watchdog {
  private timer: ReturnType<typeof setInterval> | undefined;
  private last: CheckStatus = "ok";
  private report: DoctorReport | undefined;

  constructor(
    private readonly engine: Engine,
    private readonly ctx: DoctorContext,
  ) {}

  latest(): DoctorReport | undefined {
    return this.report;
  }

  private async tell(questId: string, kind: "failed" | "info" | "needs_human", title: string, text: string): Promise<void> {
    const actions = kind === "needs_human" ? (["retry", "stop"] as const) : undefined;
    await ignoreFailure(
      this.engine.channels.deliver([], { questId, kind, title, text, ...(actions === undefined ? {} : { actions: [...actions] }) }),
      (message) => {
        this.engine.life.event(questId, "notify", message);
      },
    );
  }

  private async finding(f: Finding, now: number): Promise<void> {
    const { engine } = this;
    engine.life.event(f.questId, "watchdog", f.detail);
    const name = f.kind === "stuck" ? "arise.quest.stuck" : "arise.quest.reminder";
    engine.bus.emit(
      name,
      { quest: f.questId, step: f.stepId, kind: f.kind, detail: f.detail },
      { key: `${f.kind}:${f.questId}:${String(now)}`, source: "watchdog" },
    );
    const kind = f.kind === "stuck" ? "failed" : "needs_human";
    await this.tell(f.questId, kind, f.title, f.kind === "stuck" ? f.detail : `Reminder: ${f.title}: ${f.detail}`);
  }

  private async watcherChanges(now: number): Promise<number> {
    const { engine } = this;
    const changes = engine.watches.checkHealth(engine.baseConfig.recovery.watcherStaleFactor, now);
    for (const c of changes) {
      const { instance, health } = c;
      const payload = {
        watch: instance.id,
        watcher: instance.watcherId,
        state: health.state,
        detail: health.detail,
        lastOkAt: health.lastOkAt,
      };
      engine.bus.emit(`arise.watcher.${c.change}`, payload, { key: `${instance.id}:${String(now)}`, source: "watchdog" });
      const text =
        c.change === "unhealthy"
          ? `Watcher ${instance.watcherId} (${instance.id.slice(0, 8)}) is unhealthy: ${health.detail}`
          : `Watcher ${instance.watcherId} (${instance.id.slice(0, 8)}) recovered`;
      await this.tell(`watch:${instance.id}`, c.change === "unhealthy" ? "failed" : "info", `watcher ${instance.watcherId}`, text);
    }
    return changes.length;
  }

  async scan(now: number = Date.now()): Promise<WatchdogSummary> {
    const { engine } = this;
    let findings = 0;
    let advanced = 0;
    for (const rt of engine.repos.values()) {
      try {
        const result = scanQuests({ store: engine.store, config: rt.config, pipeline: rt.pipeline, repoId: rt.id, now });
        for (const f of result.findings) await this.finding(f, now);
        for (const id of result.advance) await rt.dispatcher.advance(id);
        findings += result.findings.length;
        advanced += result.advance.length;
      } catch (e) {
        engine.life.event(rt.id, "watchdog_error", errorText(e));
      }
    }
    const watchers = await this.watcherChanges(now);
    const report = await runDoctor(engine, this.ctx, now);
    this.report = report;
    if (report.status === "fail" && this.last !== "fail") {
      const bad = report.checks.filter((c) => c.status === "fail");
      engine.bus.emit("arise.doctor.failed", { checks: bad.map((c) => c.id) }, { key: `doctor:${String(now)}`, source: "watchdog" });
      await this.tell("doctor:arise", "failed", "arise doctor", bad.map((c) => `${c.label}: ${c.detail}`).join("\n"));
    } else if (report.status !== "fail" && this.last === "fail") {
      await this.tell("doctor:arise", "info", "arise doctor", "All failing checks recovered");
    }
    this.last = report.status;
    return { findings, advanced, watchers, doctor: report.status };
  }

  start(): void {
    this.stop();
    const every = Math.max(1, this.engine.baseConfig.recovery.watchdogMin) * MINUTE;
    this.timer = setInterval(() => {
      void ignoreFailure(this.scan(), (message) => {
        this.engine.life.event("watchdog", "error", message);
      });
    }, every);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
