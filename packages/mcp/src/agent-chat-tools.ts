import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, register, type ToolContext } from "./tools.js";

const text = z.string().trim().min(1).max(16000);

export function registerAgentChatTools(ctx: ToolContext): void {
  const chats = ctx.api.api.chats;
  const chat = chats[":id"];
  register(ctx, {
    name: "arise_chat_list",
    operation: "chat_list",
    shape: { quest: id.optional() },
    run: (a) => unwrap(chats.$get({ query: a.quest === undefined ? {} : { quest: a.quest } })),
  });
  register(ctx, {
    name: "arise_chat_create",
    operation: "chat_create",
    shape: { agent: id.optional(), text: text.optional(), title: z.string().trim().max(200).optional(), quest: id.optional() },
    run: (json) => unwrap(chats.$post({ json })),
  });
  register(ctx, {
    name: "arise_chat_get",
    operation: "chat_get",
    shape: { id, before: z.number().int().positive().optional() },
    run: (a) => unwrap(chat.$get({ param: { id: a.id }, query: a.before === undefined ? {} : { before: String(a.before) } })),
  });
  register(ctx, {
    name: "arise_chat_mark",
    operation: "chat_mark",
    shape: { id, pinned: z.boolean().optional(), done: z.boolean().optional() },
    run: ({ id: chatId, ...json }) => unwrap(chat.$patch({ param: { id: chatId }, json })),
  });
  register(ctx, {
    name: "arise_chat_send",
    operation: "chat_send",
    shape: { id, text },
    run: (a) => unwrap(chat.messages.$post({ param: { id: a.id }, json: { text: a.text } })),
  });
  register(ctx, {
    name: "arise_chat_interrupt",
    operation: "chat_interrupt",
    shape: { id },
    run: (a) => unwrap(chat.interrupt.$post({ param: { id: a.id } })),
  });
  register(ctx, {
    name: "arise_chat_stop",
    operation: "chat_stop",
    shape: { id },
    run: (a) => unwrap(chat.stop.$post({ param: { id: a.id } })),
  });
  register(ctx, {
    name: "arise_chat_delete",
    operation: "chat_delete",
    shape: { id },
    run: (a) => unwrap(chat.$delete({ param: { id: a.id } })),
  });
  register(ctx, {
    name: "arise_chat_transcript",
    operation: "chat_transcript",
    shape: { id },
    run: (a) => unwrap(chat.transcript.$get({ param: { id: a.id } })),
  });
}
