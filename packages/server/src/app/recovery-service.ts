import { type Finding, scanQuests } from "@arise/core";
import { ignoreFailure } from "@arise/sdk/ports";
import type { AutomationService } from "./automation-service.js";
import type { ConfigRuntime } from "./config-runtime.js";
import { type CheckStatus, type DoctorContext, type DoctorReport, runDoctor } from "./doctor.js";
import { type Kernel, runtimeScopeOf } from "./kernel.js";
import type { Incident } from "./chat-monitor.js";
import { checkIncidents, failedIncidents, healthIncident } from "./monitor-incidents.js";
import { scanQuestHealth } from "./quest-health.js";

export interface WatchdogSummary {
  findings: number;
  advanced: number;
  watchers: number;
  doctor: CheckStatus;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class RecoveryService {
  onIncident: ((incident: Incident) => unknown) | undefined;
  private since: number | undefined;
  private last: CheckStatus = "ok";
  private report: DoctorReport | undefined;

  constructor(
    private readonly k: Kernel,
    private readonly config: ConfigRuntime,
    private readonly automation: AutomationService,
    readonly context: DoctorContext,
  ) {}

  latest(): DoctorReport | undefined {
    return this.report;
  }

  recover(): Promise<void> {
    if (this.automation.blocked) return Promise.reject(new Error("recovery is blocked during maintenance"));
    return this.automation.track(this.recoverNow());
  }

  private async recoverNow(): Promise<void> {
    for (const rt of this.config.runtimes()) await rt.dispatcher.recover();
    this.automation.arm();
  }

  async advanceWaiting(): Promise<void> {
    if (this.automation.blocked) return;
    await this.automation.track(this.advanceWaitingNow());
  }

  private async advanceWaitingNow(): Promise<void> {
    for (const id of this.k.store.steps.waitingQuestIds()) {
      if (this.automation.blocked) return;
      const rt = this.config.runtimeFor(this.k.store.quests.get(id));
      if (rt !== undefined) await rt.dispatcher.advance(id);
    }
  }

  doctor(now: number = Date.now()): Promise<DoctorReport> {
    return runDoctor(
      {
        store: this.k.store,
        home: this.config.home,
        runtimes: runtimeScopeOf(this.k),
        config: this.config,
        watches: this.automation.watches,
      },
      this.context,
      now,
    );
  }

  scan(now: number = Date.now()): Promise<WatchdogSummary> {
    if (this.automation.blocked) return Promise.resolve({ findings: 0, advanced: 0, watchers: 0, doctor: this.last });
    return this.automation.track(this.scanNow(now));
  }

  private async scanNow(now: number): Promise<WatchdogSummary> {
    const { store, life, bus } = this.k;
    let findings = 0;
    let advanced = 0;
    for (const rt of this.config.repos.values()) {
      if (this.automation.blocked) break;
      try {
        const result = scanQuests({ store, config: rt.config, pipeline: rt.pipeline, repoId: rt.id, now });
        for (const f of result.findings) await this.finding(f, now);
        for (const id of result.advance) await rt.dispatcher.advance(id);
        findings += result.findings.length;
        advanced += result.advance.length;
      } catch (e) {
        life.event(rt.id, "watchdog_error", errorText(e));
      }
    }
    const watchers = await this.watcherChanges(now);
    const incidents = (await scanQuestHealth(this.k, this.config, now)).map(healthIncident);
    const report = await this.doctor(now);
    incidents.push(...checkIncidents(report, this.report), ...failedIncidents(store, this.since ?? now));
    this.since = now;
    this.report = report;
    for (const incident of incidents) this.raise(incident);
    if (report.status === "fail" && this.last !== "fail") {
      const bad = report.checks.filter((c) => c.status === "fail");
      bus.emit("arise.doctor.failed", { checks: bad.map((c) => c.id) }, { key: `doctor:${String(now)}`, source: "watchdog" });
      await this.tell("doctor:arise", "failed", "arise doctor", bad.map((c) => `${c.label}: ${c.detail}`).join("\n"));
    } else if (report.status !== "fail" && this.last === "fail") {
      await this.tell("doctor:arise", "info", "arise doctor", "All failing checks recovered");
    }
    this.last = report.status;
    return { findings, advanced, watchers, doctor: report.status };
  }

  private raise(incident: Incident): void {
    try {
      this.onIncident?.(incident);
    } catch (error) {
      const detail = errorText(error);
      const key = `monitor-error:${incident.key}:${detail}`;
      if (!this.k.store.events.byKey("arise.monitor.error", key)) {
        this.k.bus.emit("arise.monitor.error", { ...incident, error: detail }, { key, source: "monitor" });
      }
    }
  }

  private async tell(questId: string, kind: "failed" | "info" | "needs_human", title: string, text: string): Promise<void> {
    const actions = kind === "needs_human" ? (["retry", "stop"] as const) : undefined;
    await ignoreFailure(
      this.k.channels.deliver([], { questId, kind, title, text, ...(actions === undefined ? {} : { actions: [...actions] }) }),
      (message) => {
        this.k.life.event(questId, "notify", message);
      },
    );
  }

  private async finding(f: Finding, now: number): Promise<void> {
    this.k.life.event(f.questId, "watchdog", f.detail);
    const name = f.kind === "stuck" ? "arise.quest.stuck" : "arise.quest.reminder";
    this.k.bus.emit(
      name,
      { quest: f.questId, step: f.stepId, kind: f.kind, detail: f.detail },
      { key: `${f.kind}:${f.questId}:${String(now)}`, source: "watchdog" },
    );
    const kind = f.kind === "stuck" ? "failed" : "needs_human";
    await this.tell(f.questId, kind, f.title, f.kind === "stuck" ? f.detail : `Reminder: ${f.title}: ${f.detail}`);
  }

  private async watcherChanges(now: number): Promise<number> {
    const changes = this.automation.watches.checkHealth(this.config.baseConfig.recovery.watcherStaleFactor, now);
    for (const c of changes) {
      const { instance, health } = c;
      const payload = {
        watch: instance.id,
        watcher: instance.watcherId,
        state: health.state,
        detail: health.detail,
        lastOkAt: health.lastOkAt,
      };
      this.k.bus.emit(`arise.watcher.${c.change}`, payload, { key: `${instance.id}:${String(now)}`, source: "watchdog" });
      const text =
        c.change === "unhealthy"
          ? `Watcher ${instance.watcherId} (${instance.id.slice(0, 8)}) is unhealthy: ${health.detail}`
          : `Watcher ${instance.watcherId} (${instance.id.slice(0, 8)}) recovered`;
      await this.tell(`watch:${instance.id}`, c.change === "unhealthy" ? "failed" : "info", `watcher ${instance.watcherId}`, text);
    }
    return changes.length;
  }
}
