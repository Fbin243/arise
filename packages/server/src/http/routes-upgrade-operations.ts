import { Hono } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import { z } from "zod";
import type { UpgradeCoordinator } from "../upgrade/coordinator.js";
import { valid } from "./validate.js";

const operationParam = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{3,64}$/) });
const cursorQuery = z.object({ after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() });
const emptyBody = z.strictObject({});

function cursor(raw: string | undefined, query: number | undefined): number | undefined {
  if (query !== undefined) return query;
  if (raw === undefined) return 0;
  if (!/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

async function sendBatch(
  stream: SSEStreamingApi,
  coordinator: UpgradeCoordinator,
  id: string,
  seq: number,
): Promise<{ seq: number; done: boolean }> {
  const batch = coordinator.events(id, seq, 200);
  const operation = coordinator.operation(id);
  if (batch === undefined || operation === undefined) return { seq, done: true };
  if (batch.gap || seq > operation.seq) {
    await stream.writeSSE({ event: "snapshot", id: String(operation.seq), data: JSON.stringify(operation) });
    return { seq: operation.seq, done: operation.outcome !== null };
  }
  for (const event of batch.events) {
    await stream.writeSSE({ event: "upgrade", id: String(event.seq), data: JSON.stringify(event) });
  }
  return { seq: batch.events.at(-1)?.seq ?? seq, done: operation.outcome !== null };
}

export function upgradeOperationRoutes(coordinator: UpgradeCoordinator | undefined) {
  return new Hono()
    .get("/upgrade/operations/:id", valid("param", operationParam), (c) => {
      c.header("cache-control", "no-store");
      if (coordinator === undefined) return c.json({ error: "upgrade coordinator is unavailable", code: "upgrade-unavailable" }, 503);
      const operation = coordinator.operation(c.req.valid("param").id);
      if (operation === undefined) return c.json({ error: "unknown operation", code: "operation-not-found" }, 404);
      return c.json(operation);
    })
    .post("/upgrade/operations/:id/cancel", valid("param", operationParam), valid("json", emptyBody), async (c) => {
      if (coordinator === undefined) return c.json({ error: "upgrade coordinator is unavailable", code: "upgrade-unavailable" }, 503);
      const result = await coordinator.cancelAsync(c.req.valid("param").id);
      if (!result.ok) return c.json({ error: result.message, code: "cancel-refused" }, result.status);
      return c.json(result);
    })
    .get("/upgrade/operations/:id/events", valid("param", operationParam), valid("query", cursorQuery), (c) => {
      const id = c.req.valid("param").id;
      if (coordinator === undefined || coordinator.operation(id) === undefined) {
        return c.json({ error: "unknown operation", code: "not-found" }, 404);
      }
      const after = cursor(c.req.header("last-event-id"), c.req.valid("query").after);
      if (after === undefined) return c.json({ error: "invalid event cursor", code: "invalid-cursor" }, 400);
      c.header("cache-control", "no-store");
      return streamSSE(c, async (stream) => {
        let seq = after;
        while (!stream.aborted) {
          const sent = await sendBatch(stream, coordinator, id, seq);
          seq = sent.seq;
          if (sent.done) return;
          await stream.sleep(1000);
        }
      });
    });
}
