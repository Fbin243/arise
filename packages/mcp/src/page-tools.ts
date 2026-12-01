import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, register, type ToolContext } from "./tools.js";

export function registerPageTools(ctx: ToolContext): void {
  const api = ctx.api.api;
  register(ctx, {
    name: "arise_quest_summary_page",
    operation: "quest_summary_page",
    shape: {
      limit: z.number().int().min(1).max(200).default(100),
      q: z.string().max(256).optional(),
      after: id.optional(),
      repo: id.optional(),
    },
    run: ({ limit, ...query }) => unwrap(api["quest-summaries"].$get({ query: { ...query, limit: String(limit) } })),
  });
  register(ctx, {
    name: "arise_quest_identity_resolve",
    operation: "quest_identity_resolve",
    shape: { prefix: id },
    run: (param) => unwrap(api["quest-identities"][":prefix"].$get({ param })),
  });
  register(ctx, {
    name: "arise_quest_transcript_page",
    operation: "quest_transcript_page",
    shape: {
      id,
      sessionId: id,
      limit: z.number().int().min(1).max(50).default(20),
      maxBytes: z.number().int().min(1024).max(262144).default(65536),
      deadlineMs: z.number().int().min(100).max(5000).default(3000),
      cursor: z.string().min(1).max(4096).optional(),
    },
    run: ({ id: quest, limit, maxBytes, deadlineMs, ...query }) =>
      unwrap(
        api.quests[":id"]["transcript-page"].$get({
          param: { id: quest },
          query: { ...query, limit: String(limit), maxBytes: String(maxBytes), deadlineMs: String(deadlineMs) },
        }),
      ),
  });
}
