import type { Hono } from "hono";
import type { ProviderAuthPort as AccountsHost } from "@arise/sdk/ports";

async function body(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
  const value: unknown = await c.req.json().catch(() => ({}));
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

export function mountAccounts(api: Hono, accounts: AccountsHost): void {
  api.get("/models", async (c) => c.json({ available: await accounts.models() }));
  api.get("/providers", async (c) => c.json(await accounts.providers()));
  api.post("/providers/:id/key", async (c) => {
    const key = text(await body(c), "key");
    if (key === "") return c.json({ error: "key required" }, 400);
    await accounts.connectKey(c.req.param("id"), key);
    return c.json({ ok: true });
  });
  api.post("/providers/:id/oauth", async (c) => {
    const methodId = text(await body(c), "methodId");
    if (methodId === "") return c.json({ error: "methodId required" }, 400);
    return c.json(await accounts.startOauth(c.req.param("id"), methodId));
  });
  api.get("/providers/:id/oauth/:attempt", async (c) => c.json(await accounts.oauthStatus(c.req.param("id"), c.req.param("attempt"))));
  api.post("/providers/:id/oauth/:attempt/complete", async (c) => {
    const code = text(await body(c), "code");
    await accounts.completeOauth(c.req.param("id"), c.req.param("attempt"), code === "" ? undefined : code);
    return c.json({ ok: true });
  });
}
