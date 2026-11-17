import type { Engine } from "./engine.js";

export function questSteps(engine: Engine, questId: string) {
  const q = engine.store.mustQuest(questId);
  const def = engine.repos.get(q.repo_id)?.pipeline.registries.pipelines.get(q.pipeline)?.value;
  const rows = new Map(engine.store.steps(questId).map((r) => [r.step_id, r]));
  const known = (def?.steps ?? []).map((s) => {
    const r = rows.get(s.id);
    rows.delete(s.id);
    return {
      id: s.id,
      kind: s.kind,
      stage: s.stage ?? s.id,
      bot: s.bot ?? null,
      needs: s.needs,
      status: r?.status ?? "pending",
      attempts: r?.attempts ?? 0,
      detail: r?.detail ?? null,
      updatedAt: r?.updated_at ?? null,
    };
  });
  const orphans = [...rows.values()].map((r) => ({
    id: r.step_id,
    kind: null,
    stage: r.step_id,
    bot: null,
    needs: [],
    status: r.status,
    attempts: r.attempts,
    detail: r.detail,
    updatedAt: r.updated_at,
  }));
  return [...known, ...orphans];
}
