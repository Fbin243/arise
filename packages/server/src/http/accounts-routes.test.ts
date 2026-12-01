import { expect, test } from "bun:test";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { accountRoutes } from "./accounts-routes.js";

test("model listing returns available providers alongside sanitized native preparation diagnostics", async () => {
  const available = [{ ref: "other/model", provider: "other", name: "Other" }];
  const diagnostics = [{ provider: "claude-agent", operation: "prepare-models", message: "Native account unavailable", status: 404 }];
  const accounts: ProviderAuthPort = {
    models: async () => available,
    diagnostics: () => diagnostics,
    providers: async () => [],
    connectKey: async () => undefined,
    startOauth: async () => ({ attemptId: "unused", url: "", instructions: "", needsCode: false }),
    oauthStatus: async () => ({ status: "expired" }),
    completeOauth: async () => undefined,
  };
  const app = accountRoutes(accounts);
  const response = await app.request("/models");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ available, diagnostics });
  delete accounts.diagnostics;
  expect(await (await app.request("/models")).json()).toEqual({ available, diagnostics: [] });
});
