import type { Env } from "hono";
import { createMiddleware } from "hono/factory";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";

export function requireQuest(engine: QuestService) {
  return createMiddleware<Env, "/quests/:id/*">(async (c, next) => {
    const id = c.req.param("id");
    if (engine.store.quests.get(id) === undefined) throw new HttpError(404, `unknown quest ${id}`);
    await next();
  });
}
