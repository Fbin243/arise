import { type QuestRow, type StepFacts, stepFactsOf } from "@arise/core";
import type { ConfigRuntime } from "./config-runtime.js";
import type { Kernel } from "./kernel.js";
import { questDetail, questView } from "./quest-view.js";
import { questSteps } from "./quest-steps.js";

export class QuestQueries {
  constructor(
    private readonly k: Kernel,
    private readonly config: ConfigRuntime,
  ) {}

  stepFacts(q: QuestRow): StepFacts {
    return stepFactsOf(
      this.config.runtimeFor(q)?.pipeline.registries.pipelines.get(q.pipeline)?.value.steps ?? [],
      this.k.store.steps.list(q.id),
    );
  }

  steps(questId: string) {
    return questSteps({ store: this.k.store, config: this.config }, questId);
  }

  timeline(questId: string) {
    const rows = this.k.store.transitions.list(questId);
    const first = rows[0]?.at ?? 0;
    return rows.map((r) => ({ id: r.id, stepId: r.stepId, from: r.from, to: r.to, event: r.event, at: r.at, sinceStart: r.at - first }));
  }

  view(q: QuestRow) {
    return questView(
      this.k.store,
      (row) => this.stepFacts(row),
      (id) => this.steps(id),
      q,
    );
  }

  list() {
    return this.k.store.quests.all().map((q) => this.view(q));
  }

  detail(questId: string) {
    return questDetail(
      this.k.store,
      (q) => this.view(q),
      (id) => this.steps(id),
      questId,
    );
  }
}
