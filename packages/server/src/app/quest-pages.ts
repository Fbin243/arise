import { type Activity, type Store, deriveDisplay, parseHint, parsePause } from "@arise/core";
import { type PendingFormsOf, runtimeFormDisplay } from "./runtime-form-view.js";

type PageInput = Parameters<Store["quests"]["page"]>[0];
type SummaryRow = ReturnType<Store["quests"]["page"]>["items"][number];

function summary(store: Store, row: SummaryRow) {
  const pause = parsePause(store.stepState.pause(row.id));
  const hint = parseHint(store.stepState.hint(row.id));
  const display = deriveDisplay({
    completed: Boolean(row.completed),
    terminated: Boolean(row.terminated),
    needsHuman: Boolean(row.needs_human),
    haltedStep: Boolean(row.halted_step),
    activity: row.activity as Activity,
    ...(hint === undefined ? {} : { hint }),
    ...(pause === undefined ? {} : { pause: pause.reason }),
  });
  return {
    id: row.id,
    repoId: row.repo_id,
    title: row.title,
    pipeline: row.pipeline,
    stage: row.stage,
    activity: row.activity,
    ...display,
    displayScope: "quest" as const,
    displayComplete: false,
    needsHumanReason: row.needs_human_reason,
    createdAt: row.created_at,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
  };
}

export function questSummaries(store: Store, input: PageInput, pendingForms?: PendingFormsOf) {
  const page = store.quests.page(input);
  return {
    ...page,
    items: page.items.map((row) => {
      const view = summary(store, row);
      return { ...view, ...runtimeFormDisplay(view, pendingForms?.(row.id) ?? []) };
    }),
  };
}
