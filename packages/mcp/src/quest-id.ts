import { unwrap } from "@arise/client";
import type { ToolContext } from "./tools.js";

export async function resolveQuestId(ctx: ToolContext, prefix: string): Promise<string> {
  const result = await unwrap(ctx.api.api["quest-identities"][":prefix"].$get({ param: { prefix } }));
  return result.id;
}
