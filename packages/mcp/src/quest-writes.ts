import { ApiError, unwrap } from "@arise/client";
import { z } from "zod";
import { id, object, register, type ToolContext } from "./tools.js";
import { resolveQuestId } from "./quest-id.js";

const reasonShape = { id, reason: z.string().optional() };
const signal = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("decide"), choice: id, note: z.string().optional(), quest: id.optional() }),
  z.strictObject({ kind: z.literal("message"), text: id, quest: id.optional() }),
  z.strictObject({ kind: z.literal("resume"), quest: id.optional() }),
  z.strictObject({ kind: z.literal("stop"), reason: z.string().optional(), quest: id.optional() }),
]);

export function registerQuestWrites(ctx: ToolContext): void {
  const c = ctx.api.api.quests[":id"];
  register(ctx, {
    name: "arise_quest_signal",
    operation: "quest_signal",
    shape: { id, signal },
    normalize: (a) => {
      if (a.signal.quest !== undefined && a.signal.quest !== a.id) {
        throw new ApiError("Signal quest must match the exact target", 400);
      }
      return Promise.resolve(a);
    },
    run: (a) => unwrap(c.signal.$post({ param: { id: a.id }, json: a.signal })),
  });
  register(ctx, {
    name: "arise_quest_decide",
    operation: "quest_decide",
    shape: { id, choice: id, note: z.string().optional() },
    run: ({ id: quest, ...json }) => unwrap(c.decide.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_quest_message",
    operation: "quest_message",
    shape: { id, text: id },
    run: ({ id: quest, ...json }) => unwrap(c.message.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_quest_stop",
    operation: "quest_stop",
    shape: reasonShape,
    emergency: true,
    run: ({ id: quest, ...json }) => unwrap(c.stop.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_quest_restart",
    operation: "quest_restart",
    shape: { id, fromStart: z.boolean().optional() },
    run: ({ id: quest, ...json }) => unwrap(c.restart.$post({ param: { id: quest }, json })),
  });
  for (const operation of ["pause", "interrupt"] as const) {
    register(ctx, {
      name: `arise_quest_${operation}`,
      operation: `quest_${operation}`,
      shape: reasonShape,
      run: ({ id: quest, ...json }) => unwrap(c[operation].$post({ param: { id: quest }, json })),
    });
  }
  register(ctx, {
    name: "arise_quest_unpause",
    operation: "quest_unpause",
    shape: { id },
    run: (a) => unwrap(c.unpause.$post({ param: a })),
  });
  register(ctx, {
    name: "arise_quest_facts_set",
    operation: "quest_facts_set",
    shape: { id, facts: object, replace: z.boolean().optional() },
    run: ({ id: quest, ...json }) => unwrap(c.facts.$put({ param: { id: quest }, json })),
  });
  registerSteps(ctx);
  registerAliases(ctx);
}

function registerSteps(ctx: ToolContext): void {
  const c = ctx.api.api.quests[":id"].steps[":step"];
  register(ctx, {
    name: "arise_step_retry",
    operation: "step_retry",
    shape: { id, step: id },
    run: (a) => unwrap(c.retry.$post({ param: a })),
  });
  register(ctx, {
    name: "arise_step_skip",
    operation: "step_skip",
    shape: { id, step: id, reason: z.string().optional() },
    run: ({ reason, ...param }) => unwrap(c.skip.$post({ param, json: { reason } })),
  });
  register(ctx, {
    name: "arise_step_goto",
    operation: "step_goto",
    shape: { id, step: id, text: z.string().optional() },
    run: ({ text, ...param }) => unwrap(c.goto.$post({ param, json: { text } })),
  });
}

function registerAliases(ctx: ToolContext): void {
  const c = ctx.api.api.quests[":id"];
  const normalize = async <T extends { id: string }>(a: T): Promise<T> => ({ ...a, id: await resolveQuestId(ctx, a.id) });
  register(ctx, {
    name: "arise_decide",
    operation: "quest_decide",
    shape: { id, choice: id, note: z.string().optional() },
    normalize,
    run: ({ id: quest, ...json }) => unwrap(c.decide.$post({ param: { id: quest }, json })),
  });
  for (const name of ["arise_message", "arise_feedback", "arise_steer"]) {
    register(ctx, {
      name,
      operation: "quest_message",
      shape: { id, text: id },
      normalize,
      run: ({ id: quest, ...json }) => unwrap(c.message.$post({ param: { id: quest }, json })),
    });
  }
  register(ctx, {
    name: "arise_answer",
    operation: "quest_decide",
    shape: { id, text: id },
    normalize,
    run: (a) => unwrap(c.decide.$post({ param: { id: a.id }, json: { choice: "answer", note: a.text } })),
  });
  register(ctx, {
    name: "arise_approve",
    operation: "quest_decide",
    shape: { id },
    normalize,
    run: (a) => unwrap(c.decide.$post({ param: a, json: { choice: "approve" } })),
  });
  for (const name of ["arise_stop", "arise_reject"]) {
    register(ctx, {
      name,
      operation: "quest_stop",
      shape: { id },
      normalize,
      emergency: true,
      run: (a) => unwrap(c.stop.$post({ param: a, json: name === "arise_reject" ? { reason: "rejected by human" } : {} })),
    });
  }
  for (const name of ["arise_restart", "arise_retry"]) {
    register(ctx, {
      name,
      operation: "quest_restart",
      shape: { id, fromStart: z.boolean().optional() },
      normalize,
      run: ({ id: quest, ...json }) => unwrap(c.restart.$post({ param: { id: quest }, json })),
    });
  }
}
