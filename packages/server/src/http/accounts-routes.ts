import { Hono } from "hono";
import { z } from "zod";
import type { ProviderAuthPort as AccountsHost } from "@arise/sdk/ports";
import { requiredText, valid } from "./validate.js";
import { providerConnectRoutes } from "./provider-connect-routes.js";
import { providerProfileRoutes } from "./provider-profile-routes.js";

const keyBody = z.object({ key: requiredText("key") });
const oauthBody = z.object({ methodId: requiredText("methodId") });
const completeBody = z.object({ code: z.string().trim().optional() });

export function accountRoutes(accounts: AccountsHost) {
  return new Hono()
    .route("/", providerConnectRoutes(accounts))
    .route("/", providerProfileRoutes(accounts))
    .get("/models", async (c) => {
      const available = await accounts.models();
      return c.json({ available, diagnostics: accounts.diagnostics?.() ?? [] });
    })
    .get("/providers", async (c) => c.json(await accounts.providers()))
    .post("/providers/:id/key", valid("json", keyBody), async (c) => {
      await accounts.connectKey(c.req.param("id"), c.req.valid("json").key);
      return c.json({ ok: true });
    })
    .post("/providers/:id/oauth", valid("json", oauthBody), async (c) =>
      c.json(await accounts.startOauth(c.req.param("id"), c.req.valid("json").methodId)),
    )
    .get("/providers/:id/oauth/:attempt", async (c) => c.json(await accounts.oauthStatus(c.req.param("id"), c.req.param("attempt"))))
    .post("/providers/:id/oauth/:attempt/complete", valid("json", completeBody), async (c) => {
      const code = c.req.valid("json").code;
      await accounts.completeOauth(c.req.param("id"), c.req.param("attempt"), code === undefined || code === "" ? undefined : code);
      return c.json({ ok: true });
    });
}
