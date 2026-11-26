import { Hono } from "hono";
import { z } from "zod";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { requiredText, valid } from "./validate.js";

const connectBody = z
  .object({
    kind: z.enum(["key", "oauth", "command", "external"]),
    methodId: requiredText("methodId"),
    key: z.string().optional(),
    label: z.string().trim().min(1).max(120).optional(),
    replaceProfile: requiredText("replaceProfile").optional(),
    answer: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
  })
  .refine((input) => input.kind !== "key" || Boolean(input.key?.trim()), { message: "API key required", path: ["key"] });
const attemptParam = z.object({
  id: requiredText("id"),
  kind: z.enum(["oauth", "command"]),
  attempt: requiredText("attempt"),
});

export function providerConnectRoutes(accounts: ProviderAuthPort) {
  return new Hono()
    .post("/providers/:id/connect", valid("json", connectBody), async (c) => {
      if (!accounts.connect) return c.json({ error: "Runtime does not support this connection method" }, 501);
      const body = c.req.valid("json");
      return c.json({
        attempt: await accounts.connect(c.req.param("id"), {
          kind: body.kind,
          methodId: body.methodId,
          ...(body.key === undefined ? {} : { key: body.key }),
          ...(body.answer === undefined ? {} : { answer: body.answer }),
          ...(body.label === undefined ? {} : { label: body.label }),
          ...(body.replaceProfile === undefined ? {} : { replaceProfile: body.replaceProfile }),
        }),
      });
    })
    .get("/providers/:id/connection/:kind/:attempt", valid("param", attemptParam), async (c) => {
      if (!accounts.connectionStatus) return c.json({ error: "Runtime does not support connection status" }, 501);
      const { id, kind, attempt } = c.req.valid("param");
      return c.json(await accounts.connectionStatus(id, { kind, attemptId: attempt }));
    })
    .delete("/providers/:id/connection/:kind/:attempt", valid("param", attemptParam), async (c) => {
      if (!accounts.cancelConnection) return c.json({ error: "Runtime does not support cancelling connections" }, 501);
      const { id, kind, attempt } = c.req.valid("param");
      await accounts.cancelConnection(id, { kind, attemptId: attempt });
      return c.json({ ok: true });
    });
}
