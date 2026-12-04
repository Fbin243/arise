import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { createEnv, QuestService } from "@arise/server";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { SCRIPT_KINDS, SCRIPT_PROTOCOL } from "@arise/sdk/protocol";
import { createApiClient } from "../packages/client/src/api.js";
import type { SurfaceEndpoint } from "../packages/client/src/surface-contract.js";
import {
  agentSurface,
  type SurfaceCall,
  type SurfaceOperationId,
  type SurfaceRequest,
  type SurfaceResponse,
  surfaceRiskDescriptions,
} from "../packages/client/src/surface-catalog.js";
import {
  surfaceDeferredCapabilities,
  surfaceLocalExceptions,
  surfaceTransportExceptions,
} from "../packages/client/src/surface-exceptions.js";
import { createApp } from "../packages/server/src/http/app.js";
import { ApiAuth } from "../packages/server/src/http/auth.js";
import { createWebhookApp } from "../packages/server/src/http/webhooks.js";
import { ActivityHub } from "../packages/server/src/infra/activity.js";
import { ChangeBroadcaster } from "../packages/server/src/infra/cdc.js";

const accounts: ProviderAuthPort = {
  models: async () => [],
  providers: async () => [],
  connectKey: async () => undefined,
  startOauth: async () => ({ attemptId: "fixture", url: "", instructions: "", needsCode: false }),
  oauthStatus: async () => ({ status: "pending" }),
  completeOauth: async () => undefined,
};

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "arise-agent-surface-"));
  const home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  const fake = makeFakePorts();
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    home,
    stopFile: join(dir, "STOP"),
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  const app = createApp({
    engine,
    auth: new ApiAuth("fixture-only"),
    accounts,
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: engine.stopFile,
  });
  return { dir, engine, app, webhook: createWebhookApp(engine) };
}

function routeKeys(routes: { method: string; path: string }[]): string[] {
  return [...new Set(routes.filter((route) => route.method !== "ALL").map((route) => `${route.method} ${route.path}`))].sort();
}

type MissingBindings = {
  [Id in SurfaceOperationId]: [SurfaceCall<Id>] extends [never] ? Id : never;
}[SurfaceOperationId];

type MissingResponses = {
  [Id in SurfaceOperationId]: [SurfaceResponse<Id>] extends [never] ? Id : never;
}[SurfaceOperationId];

describe("agent surface foundation", () => {
  test("accounts for actual mounted daemon and ingress operations, including expanded registry routes", () => {
    const ctx = fixture();
    try {
      const operations = Object.values(agentSurface).map(({ method, path }) => ({ method, path }));
      const exceptions = surfaceTransportExceptions.filter((entry) => entry.listener === "daemon" && entry.method !== "OPTIONS");
      expect(routeKeys(ctx.app.routes)).toEqual(routeKeys([...operations, ...exceptions]));
      const ingress = surfaceTransportExceptions.filter((entry) => entry.listener === "webhook");
      expect(routeKeys(ctx.webhook.routes)).toEqual(routeKeys(ingress));
      expect(operations.length).toBe(new Set(operations.map(({ method, path }) => `${method} ${path}`)).size);
    } finally {
      ctx.engine.close();
      rmSync(ctx.dir, { recursive: true, force: true });
    }
  });

  test("accounts for desktop upgrade handoffs only as daemon transport exceptions", () => {
    const isDesktopHandoff = ({ path }: { path: string }) => path.startsWith("/api/upgrade/desktop/");
    expect(Object.values(agentSurface).filter(isDesktopHandoff)).toEqual([]);
    expect(routeKeys(surfaceTransportExceptions.filter((entry) => entry.listener === "daemon" && isDesktopHandoff(entry)))).toEqual([
      "POST /api/upgrade/desktop/abort",
      "POST /api/upgrade/desktop/cancel",
      "POST /api/upgrade/desktop/prepare",
      "POST /api/upgrade/desktop/seal",
    ]);
  });

  test("every catalog operation binds to the typed Hono client without runtime server access", () => {
    const bindings: [MissingBindings] extends [never] ? true : MissingBindings = true;
    const responseBindings = {} satisfies Record<MissingResponses, true>;
    const invalidPath: [SurfaceEndpoint<{ path: "/api/not-mounted"; method: "GET" }>] extends [never] ? true : false = true;
    const invalidMethod: [SurfaceEndpoint<{ path: "/api/health"; method: "DELETE" }>] extends [never] ? true : false = true;
    const union: [SurfaceCall<SurfaceOperationId>] extends [never] ? false : true = true;
    const input = {
      json: { text: "fixture", source: "cli", facts: { count: 1 }, mode: "autonomous", key: "request-key" },
    } satisfies SurfaceRequest<"request_submit">;
    const output = { ok: true } satisfies SurfaceResponse<"system_health">;
    const exactId = { param: { id: "owner/name:full-id" } } satisfies SurfaceRequest<"quest_get">;
    expect(bindings).toBe(true);
    expect(responseBindings).toEqual({});
    expect(invalidPath).toBe(true);
    expect(invalidMethod).toBe(true);
    expect(union).toBe(true);
    expect(input.json.facts.count).toBe(1);
    expect(output.ok).toBe(true);
    expect(exactId.param.id).toBe("owner/name:full-id");
  });

  test("typed client bindings preserve and encode complete IDs and namespaced pack segments", async () => {
    const urls: string[] = [];
    const client = createApiClient("http://localhost:1", async (input) => {
      urls.push(String(input));
      return Response.json({ ok: true });
    });
    const id = "owner/name:full id%";
    const quest: SurfaceRequest<"quest_get"> = { param: { id } };
    const entry: SurfaceRequest<"registry_agents_get"> = { param: { id }, query: { repo: "fixture repo" } };
    const pack: SurfaceRequest<"pack_get"> = { param: { owner: "owner space", name: "name:full%" }, query: {} };
    await client.api.quests[":id"].$get(quest);
    await client.api.agents[":id"].$get(entry);
    await client.api.packs[":owner"][":name"].$get(pack);
    expect(urls.map((url) => new URL(url).pathname)).toEqual([
      `/api/quests/${encodeURIComponent(id)}`,
      `/api/agents/${encodeURIComponent(id)}`,
      `/api/packs/${encodeURIComponent(pack.param.owner)}/${encodeURIComponent(pack.param.name)}`,
    ]);
    expect(new URL(urls[1] ?? "").searchParams.get("repo")).toBe("fixture repo");
  });

  test("publishes reviewed risk semantics rather than classifying by HTTP verb", () => {
    expect(Object.keys(surfaceRiskDescriptions).sort()).toEqual(["D", "N", "R", "W", "X"]);
    expect(agentSurface.pack_search.risk).toBe("N");
    expect(agentSurface.doctor_get.risk).toBe("N");
    expect(agentSurface.route_test.risk).toBe("X");
    expect(agentSurface.webhook_test.risk).toBe("X");
    expect(agentSurface.registry_cron_test.risk).toBe("X");
    expect(agentSurface.registry_mcps_test.risk).toBe("X");
    expect(agentSurface.registry_agents_test.risk).toBe("R");
    expect(agentSurface.registry_skills_test.risk).toBe("R");
    expect(agentSurface.registry_pipelines_test.risk).toBe("R");
    expect(agentSurface.registry_triggers_test.risk).toBe("R");
    expect(agentSurface.quest_signal.risk).toBe("D");
    expect(agentSurface.runtime_form_reply.risk).toBe("D");
    expect(agentSurface.system_stop.risk).toBe("W");
    expect(agentSurface.system_resume.risk).toBe("D");
    expect(Object.values(agentSurface).every((entry) => entry.risk in surfaceRiskDescriptions)).toBe(true);
  });

  test("preserves all seven script kinds and protocol two without adding a protocol selector", () => {
    const selector: "protocol" extends keyof SurfaceRequest<"script_test">["json"] ? true : false = false;
    const inputs = SCRIPT_KINDS.map((kind) => ({ json: { kind, run: "fixture" } }) satisfies SurfaceRequest<"script_test">);
    expect(SCRIPT_PROTOCOL).toBe(2);
    expect(inputs.map((input) => input.json.kind)).toEqual(["step", "cron", "webhook", "notify", "watch", "guardrail", "route"]);
    expect(selector).toBe(false);
  });

  test("keeps registry views distinct from operational views and production delivery", () => {
    expect(agentSurface.registry_cron_list.path).toBe("/api/registry/entries/cron");
    expect(agentSurface.cron_list.path).toBe("/api/cron");
    expect(agentSurface.registry_webhooks_list.path).toBe("/api/registry/entries/webhooks");
    expect(agentSurface.webhook_list.path).toBe("/api/webhooks");
    expect(agentSurface.webhook_validate.path).toBe("/api/webhooks/:id/validate");
    expect(agentSurface.webhook_test.path).toBe("/api/webhooks/:id/test");
    expect(surfaceTransportExceptions.find((entry) => entry.path === "/hooks/:id")?.listener).toBe("webhook");
    expect(surfaceTransportExceptions.find((entry) => entry.method === "OPTIONS")?.reason).toContain("preflight");
  });

  test("does not turn file-only features or unimplemented frontends into completeness claims", () => {
    expect(surfaceLocalExceptions.map((entry) => entry.id)).toContain("external_agent_config");
    expect(surfaceDeferredCapabilities.map((entry) => entry.id)).toEqual([
      "nested_file_authoring",
      "upgrade_trust",
      "bounded_reads",
      "mcp_cli_parity",
    ]);
    expect(surfaceDeferredCapabilities.every((entry) => entry.reason.length > 0)).toBe(true);
    expect(surfaceLocalExceptions.every((entry) => entry.reason.length > 0)).toBe(true);
    expect(surfaceTransportExceptions.every((entry) => entry.reason.length > 0)).toBe(true);
  });
});
