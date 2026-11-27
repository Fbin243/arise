import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";

export interface DialogueInput {
  quest: string;
  agent: string;
  message: string;
  key: string;
}

const submissions = new WeakMap<QuestService, Promise<void>>();

export async function askAgent(engine: QuestService, input: DialogueInput) {
  const previous = submissions.get(engine) ?? Promise.resolve();
  let release: (() => void) | undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  submissions.set(engine, current);
  await previous;
  try {
    return await submitAdvice(engine, input);
  } finally {
    release?.();
    if (submissions.get(engine) === current) submissions.delete(engine);
  }
}

export function dialogueResult(engine: QuestService, id: string) {
  const quest = engine.store.quests.get(id);
  if (!quest || engine.store.links.parents(id, "dialogue").length === 0) throw new HttpError(404, "consultation not found");
  const text = engine.store.outputs.all(id)["answer"]?.["text"];
  const status = engine.queries.view(quest).status;
  if (status === "cleared") return { state: "done" as const, text: typeof text === "string" ? text : "", id };
  if (status === "needs_input" || quest.terminated) return { state: "blocked" as const, text: "consultation needs attention", id };
  return { state: "pending" as const, text: "", id };
}

function existingAdvice(engine: QuestService, children: string[], input: DialogueInput) {
  const key = `dialogue:${input.quest}:${input.key}`;
  const prior = children.find((id) => engine.store.facts.all(id)["dialogue.key"] === key);
  if (!prior) return;
  const facts = engine.store.facts.all(prior);
  if (facts["dialogue.agent"] !== input.agent || facts["dialogue.message"] !== input.message) {
    throw new HttpError(409, "request key already used with different content");
  }
  return { id: prior };
}

async function submitAdvice(engine: QuestService, input: DialogueInput) {
  const parent = engine.store.quests.get(input.quest);
  if (!parent) throw new HttpError(404, "quest not found");
  if (engine.store.links.parents(parent.id, "dialogue").length > 0) throw new HttpError(422, "nested consultations are disabled");
  const runtime = engine.config.runtimeOf(parent.id);
  const recipient = runtime.pipeline.registries.agents.get(input.agent);
  if (!recipient?.enabled) throw new HttpError(422, "unknown or disabled recipient");
  const children = engine.store.links.children(parent.id, "dialogue");
  const key = `dialogue:${parent.id}:${input.key}`;
  const prior = existingAdvice(engine, children, input);
  if (prior) return prior;
  if (engine.queries.view(parent).status !== "working") throw new HttpError(409, "caller quest must be working");
  const active = engine.store.quests.all().filter((quest) => engine.queries.view(quest).status === "working").length;
  if (active >= runtime.config.limits.maxConcurrent) {
    throw new HttpError(409, "no spare quest slot for consultation; retry later without waiting");
  }
  const pipeline = runtime.pipeline.registries.pipelines.get("agent-dialogue")?.value;
  if ((pipeline?.limits?.maxCostPerQuestUsd ?? Infinity) > 1 || (pipeline?.limits?.maxMinutes ?? Infinity) > 3) {
    throw new HttpError(422, "consultation requires a bounded advice pipeline");
  }
  if (children.length >= 4) throw new HttpError(422, "consultation limit reached");
  const reserved = children.length + 1;
  if (engine.store.costs.ofQuest(parent.id) + reserved >= runtime.config.limits.maxCostPerQuestUsd) {
    throw new HttpError(422, "insufficient caller budget for consultation");
  }
  const outcome = await engine.requests.submit({
    text: `Give advice only. Do not edit files or delegate further. Escalate authority-sensitive decisions to the user.\n\nCaller quest: ${parent.id}\nCaller task: ${parent.prompt}\n\nQuestion:\n${input.message}`,
    source: "agent-dialogue",
    pipeline: "agent-dialogue",
    repo: parent.repo_id ?? undefined,
    parent: parent.id,
    link: "dialogue",
    key,
    facts: {
      "dialogue.agent": input.agent,
      "dialogue.message": input.message,
      "dialogue.key": key,
    },
  });
  if (!outcome.ok) throw new HttpError(422, outcome.error);
  return { id: outcome.id };
}
