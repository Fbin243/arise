import type { Signal } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { abortSession, type WatchService } from "@arise/core";
import type { ConfigRuntime } from "./config-runtime.js";
import { type Kernel, runtimeScopeOf } from "./kernel.js";
import { type QuestOptions, startQuest } from "./quest-create.js";

export class QuestCommands {
  constructor(
    private readonly k: Kernel,
    private readonly config: ConfigRuntime,
    private readonly automation: { watches: Pick<WatchService, "stopQuest"> },
  ) {}

  start(repoRef: string | null, prompt: string, opts: QuestOptions = {}): Promise<string> {
    return startQuest({ kernel: this.k, config: this.config }, repoRef, prompt, opts);
  }

  async signal(questId: string, signal: Signal): Promise<void> {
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

  async message(questId: string, text: string): Promise<void> {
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
    this.k.bus.emit("quest.steer", { quest: questId, text }, { key: `steer:${questId}:${this.k.store.id()}`, source: "user" });
  }

  resume(questId: string, text: string): void {
    this.config.runtimeOf(questId).dispatcher.resume(questId, text);
  }

  async stop(questId: string, reason = "stopped by human"): Promise<void> {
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
    for (const rt of this.config.runtimes()) rt.pipeline.interrupt(questId, reason);
    if (!this.config.runtimeFor(q)?.pipeline.compensates(questId)) await this.config.base.pipeline.dispose(questId);
  }

  restart(questId: string, opts: { fromStart?: boolean } = {}): void {
    this.config.runtimeOf(questId).dispatcher.reArise(questId, opts);
  }

  rename(questId: string, slug: string): void {
    this.k.life.rename(questId, slug);
  }

  controls(questId: string) {
    return this.config.runtimeOf(questId).dispatcher.controls;
  }
}
