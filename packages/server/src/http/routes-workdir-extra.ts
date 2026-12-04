import { Hono } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { workdirEditor, workdirPatch } from "../app/workdir-actions.js";
import { workdirRanges } from "../app/workdir-ranges.js";
import { safePath, workdirOf } from "../app/workdir-view.js";
import { watchWorkdir } from "../app/workdir-watch.js";
import { HttpError } from "../app/registry-store.js";
import { valid } from "./validate.js";

const patchQuery = z.object({ path: z.string().min(1).optional(), range: z.string().min(1).optional() });
const watchQuery = z.object({ dirs: z.string().max(16_000).default("") });
const editorBody = z.object({ path: z.string().min(1) });

async function streamWorkdir(stream: SSEStreamingApi, paths: string[]): Promise<void> {
  let pending = false;
  let failed = false;
  const close = watchWorkdir(paths, {
    changed: () => {
      pending = true;
    },
    failed: () => {
      failed = true;
    },
  });
  stream.onAbort(close);
  let ticks = 0;
  try {
    await stream.writeSSE({ event: "ready", data: "{}" });
    while (!stream.aborted) {
      await stream.sleep(250);
      if (++ticks % 60 === 0) await stream.writeSSE({ event: "ping", data: "{}" });
      if (!pending && !failed) continue;
      await stream.writeSSE({ event: failed ? "fallback" : "change", data: "{}" });
      pending = false;
      if (failed) break;
    }
  } finally {
    close();
  }
}

export function workdirExtraRoutes(engine: QuestService) {
  return new Hono()
    .get("/quests/:id/workdir/ranges", (c) => c.json({ ranges: workdirRanges(engine, c.req.param("id")) }))
    .get("/quests/:id/workdir/patch", valid("query", patchQuery), async (c) => {
      c.header("Cache-Control", "no-store");
      return c.json(await workdirPatch(engine, c.req.param("id"), c.req.valid("query")));
    })
    .post("/quests/:id/workdir/editor", valid("json", editorBody), async (c) =>
      c.json(await workdirEditor(engine, c.req.param("id"), c.req.valid("json").path)),
    )
    .get("/quests/:id/workdir/watch", valid("query", watchQuery), async (c) => {
      const w = await workdirOf(engine, c.req.param("id"));
      if (!w) throw new HttpError(404, "workdir unavailable");
      const dirs = c.req.valid("query").dirs.split("\n");
      if (dirs.length > 64) throw new HttpError(400, "too many watch directories");
      const paths = await Promise.all(dirs.map(async (path) => (await safePath(w.dir, path)).abs));
      return streamSSE(c, (stream) => streamWorkdir(stream, paths));
    });
}
