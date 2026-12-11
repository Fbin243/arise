import { type QuestRow, type StepFacts, stepFactsOf } from "@arise/core";
import type { ConfigRuntime } from "./config-runtime.js";
import type { Kernel } from "./kernel.js";
import { questDetail, questView } from "./quest-view.js";
import { questSteps } from "./quest-steps.js";
import { isTerminalDisplay, runtimeFormDisplay } from "./runtime-form-view.js";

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
    const view = this.baseView(q);
    return { ...view, ...runtimeFormDisplay(view, this.pendingForms(q.id)) };
  }

  private baseView(q: QuestRow) {
    return questView(
      this.k.store,
      (row) => this.stepFacts(row),
      (id) => this.steps(id),
      q,
    );
  }

  pendingForms = (questId: string) => this.k.options.pendingForms?.(questId) ?? [];

  list() {
    return this.k.store.quests.all().map((q) => this.view(q));
  }

  detail(questId: string) {
    const detail = questDetail(
      this.k.store,
      (q) => this.baseView(q),
      (id) => this.steps(id),
      questId,
    );
    if (detail === null) return null;
    const forms = isTerminalDisplay(detail) ? [] : this.pendingForms(questId);
    return { ...detail, ...runtimeFormDisplay(detail, forms), ...(forms.length === 0 ? {} : { runtimeForms: forms }) };
  }
}
