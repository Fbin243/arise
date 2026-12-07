import type { Signal } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { abortSession, type WatchService } from "@arise/core";
import type { ConfigRuntime } from "./config-runtime.js";
import { type Kernel, runtimeScopeOf } from "./kernel.js";
import { type QuestOptions, startQuest } from "./quest-create.js";
import type { AutomationService } from "./automation-service.js";
import { HttpError } from "./registry-store.js";

export class QuestCommands {
  constructor(
    private readonly k: Kernel,
    private readonly config: ConfigRuntime,
    private readonly automation: Pick<AutomationService, "blocked" | "track"> & { watches: Pick<WatchService, "stopQuest"> },
  ) {}

  start(repoRef: string | null, prompt: string, opts: QuestOptions): Promise<string> {
    if (this.automation.blocked) return Promise.reject(new Error("starts are blocked during maintenance"));
    return this.automation.track(startQuest({ kernel: this.k, config: this.config }, repoRef, prompt, opts));
  }

  signal(questId: string, signal: Signal): Promise<void> {
    if (this.automation.blocked && signal.kind !== "stop") return Promise.reject(new Error("signals are blocked during maintenance"));
    return this.automation.track(this.signalNow(questId, signal));
  }

  private async signalNow(questId: string, signal: Signal): Promise<void> {
    if (signal.kind !== "stop") this.requireChatIdle(questId);
    switch (signal.kind) {
      case "decide":
      case "message":
        await this.config.runtimeOf(questId).dispatcher.signal(questId, signal);
        return;
      case "resume":
        this.config.runtimeOf(questId).dispatcher.controls.unpause(questId);
        return;
      case "stop":
        await this.stop(questId, signal.reason);
        return;
    }
  }

  decide(questId: string, choice: string, note?: string): Promise<void> {
    return this.signal(questId, { kind: "decide", choice, ...(note === undefined ? {} : { note }) });
  }

  message(questId: string, text: string): Promise<void> {
    if (this.automation.blocked) return Promise.reject(new Error("messages are blocked during maintenance"));
    return this.automation.track(this.messageNow(questId, text));
  }

  private async messageNow(questId: string, text: string): Promise<void> {
    this.requireChatIdle(questId);
    const row = this.k.store.quests.get(questId);
    if (row === undefined) throw new Error(`unknown quest ${questId}`);
    if (row.needs_human) {
      this.resume(questId, text);
      return;
    }
    const rt = this.config.runtimeOf(questId);
    const gate = await rt.pipeline.signal(questId, { kind: "message", text });
    if (gate.ok) {
      if (gate.rerun) rt.dispatcher.enqueue(questId);
      return;
    }
    if ((await rt.pipeline.steer(questId, text)) > 0) return;
    this.k.bus.emit("quest.steer", { quest: questId, text }, { key: `steer:${questId}:${this.k.store.id()}`, source: "user" });
  }

  resume(questId: string, text: string): void {
    this.requireChatIdle(questId);
    if (this.automation.blocked) throw new Error("resume is blocked during maintenance");
    this.config.runtimeOf(questId).dispatcher.resume(questId, text);
  }

  stop(questId: string, reason = "stopped by human"): Promise<void> {
    return this.automation.track(this.stopNow(questId, reason));
  }

  private async stopNow(questId: string, reason: string): Promise<void> {
    const { store, life } = this.k;
    const q = store.quests.get(questId);
    if (!q) throw new Error(`unknown quest ${questId}`);
    if (q.session_id)
      await ignoreFailure(abortSession(runtimeScopeOf(this.k), q.session_id), (message) => {
        life.event(questId, "runtime.abort", message);
      });
    this.automation.watches.stopQuest(questId, "quest stopped");
    store.subscriptions.dropQuest(questId);
    life.terminate(questId, reason);
    for (const rt of this.config.runtimes()) rt.pipeline.preempt(questId, reason);
    if (!this.config.runtimeFor(q)?.pipeline.compensates(questId)) await this.config.base.pipeline.dispose(questId);
  }

  restart(questId: string, opts: { fromStart?: boolean } = {}): void {
    this.requireChatIdle(questId);
    if (this.automation.blocked) throw new Error("restart is blocked during maintenance");
    this.config.runtimeOf(questId).dispatcher.reArise(questId, opts);
  }

  rename(questId: string, slug: string): void {
    this.k.life.rename(questId, slug);
  }

  controls(questId: string) {
    return this.config.runtimeOf(questId).dispatcher.controls;
  }

  private requireChatIdle(questId: string): void {
    const pending = this.k.store.stepState.mark(questId, "@quest", "chat.pending");
    if (typeof pending === "number" && pending > 0) throw new HttpError(409, "wait for queued agent chat turns before changing the quest");
  }
}
