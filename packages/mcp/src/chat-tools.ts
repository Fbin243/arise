import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, register, type ToolContext } from "./tools.js";

export function registerChatTools(ctx: ToolContext): void {
  const c = ctx.api.api.quests[":id"].chat;
  register(ctx, {
    name: "arise_quest_chat",
    operation: "quest_chat",
    shape: { id, step: id.optional(), text: z.string().trim().min(1).max(16000) },
    run: ({ id: quest, ...json }) => unwrap(c.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_quest_chat_apply",
    operation: "quest_chat_apply",
    shape: { id, step: id.optional() },
    run: ({ id: quest, ...json }) => unwrap(c.apply.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_quest_chat_history",
    operation: "quest_chat_history",
    shape: { id, step: id.optional(), before: z.number().int().positive().optional() },
    run: (a) =>
      unwrap(
        c.$get({
          param: { id: a.id },
          query: { step: a.step, ...(a.before === undefined ? {} : { before: String(a.before) }) },
        }),
      ),
  });
}
