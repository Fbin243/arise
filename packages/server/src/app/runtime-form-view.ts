import type { RuntimeForm } from "@arise/sdk/ports";

export type PendingFormsOf = (questId: string) => RuntimeForm[];

interface QuestDisplay {
  lane: string;
  needsHumanReason: string | null;
}

interface RuntimeWaitingDisplay {
  activity: "waiting_input";
  lane: "waiting";
  status: "awaiting_answers";
  waitingOnRuntime: true;
  needsHumanReason: string;
}

export function isTerminalDisplay(quest: QuestDisplay): boolean {
  return quest.lane === "done" || quest.lane === "terminated";
}

export function runtimeFormDisplay(quest: QuestDisplay, forms: RuntimeForm[]): Partial<RuntimeWaitingDisplay> {
  const actionable = forms.some(
    (form) => form.fields.length > 0 && form.fields.every((field) => field.type === "string" || field.type === "multiselect"),
  );
  if (!actionable || quest.lane !== "working") return {};
  return {
    activity: "waiting_input",
    lane: "waiting",
    status: "awaiting_answers",
    waitingOnRuntime: true,
    needsHumanReason: quest.needsHumanReason ?? "A runtime question needs your answer.",
  };
}
