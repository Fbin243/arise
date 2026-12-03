import { expect, test } from "bun:test";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { accountRoutes } from "./accounts-routes.js";

function accounts(): ProviderAuthPort {
  return {
    models: async () => [{ ref: "healthy/chat", provider: "healthy", name: "Healthy" }],
    providers: async () => [],
    connectKey: async () => undefined,
    startOauth: async () => ({ attemptId: "", url: "", instructions: "", needsCode: false }),
    oauthStatus: async () => ({ status: "expired" }),
    completeOauth: async () => undefined,
  };
}

test("models returns HTTP 200 with healthy models and explicit provider errors", async () => {
  const port = accounts();
  const available = await port.models();
  const errors = [{ provider: "claude-agent", message: "Claude runtime setup failed: HTTP 404" }];
  port.modelListing = async () => ({ available, errors });
  port.models = async () => {
    throw new Error("Legacy listing must not run");
  };
  const response = await accountRoutes(port).request("/models");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ available, errors });
});

test("legacy array-only adapters retain available with an empty provider error list", async () => {
  const port = accounts();
  const response = await accountRoutes(port).request("/models");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ available: await port.models(), errors: [] });
});
