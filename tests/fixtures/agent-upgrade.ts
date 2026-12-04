import { rmSync } from "node:fs";
import { join } from "node:path";
import { createApiClient, createConnectionFetch } from "../../packages/client/src/index.js";
import { setup } from "../../packages/server/src/app/test-support.js";
import { createApp } from "../../packages/server/src/http/app.js";
import { ApiAuth } from "../../packages/server/src/http/auth.js";
import { ActivityHub } from "../../packages/server/src/infra/activity.js";
import { ChangeBroadcaster } from "../../packages/server/src/infra/cdc.js";
import { UpgradeCoordinator } from "../../packages/server/src/upgrade/coordinator.js";
import { Journal, journalDir } from "../../packages/server/src/upgrade/journal.js";
import { UpgradeService } from "../../packages/server/src/upgrade/service.js";

export function upgradeFixture() {
  const ctx = setup();
  const identity = () => ({
    productVersion: "1.0.0",
    apiVersion: 1,
    configVersion: 1,
    schemaIndex: 1,
    buildId: "fixture-build",
    assetsHash: "fixture-assets",
    bootId: "fixture-boot",
    upgradeProtocolVersion: 1,
    installation: {
      kind: "source" as const,
      canApply: false,
      applyMechanism: "manual" as const,
      reason: "source-checkout",
      destination: null,
      manual: null,
    },
  });
  const counters = { discovery: 0, downloads: 0, spawn: 0 };
  const service = new UpgradeService({
    home: ctx.home,
    engine: ctx.engine,
    identity,
    enabled: true,
    drainMs: 100,
    activity: () => ctx.engine.maintenance.activity(),
    source: {
      list: async () => {
        counters.discovery++;
        return { status: "ok", etag: undefined, releases: [] };
      },
      download: async () => {
        counters.downloads++;
        throw new Error("no fixture download permitted");
      },
    },
  });
  const coordinator = new UpgradeCoordinator({
    home: ctx.home,
    apiBase: "http://127.0.0.1:7777",
    service,
    engine: ctx.engine,
    gate: ctx.engine.maintenance,
    enabled: true,
    drainMs: 100,
    readinessMs: 100,
    windowMs: 0,
    stopWaitMs: 100,
    spawnWorker: () => {
      counters.spawn++;
      throw new Error("no fixture worker permitted");
    },
    handoff: () => {
      throw new Error("no fixture process handoff permitted");
    },
    report: (error) => {
      throw error;
    },
  });
  const app = fixtureApp({ ctx, identity, service, coordinator });
  const server = Bun.serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0, idleTimeout: 0 });
  const origin = `http://127.0.0.1:${String(server.port)}`;
  const api = createApiClient(
    origin,
    createConnectionFetch({ baseUrl: origin, origin }, async () => "upgrade-fixture-token"),
  );
  return {
    ...ctx,
    counters,
    origin,
    api,
    journal: (id: string) => new Journal(journalDir(ctx.home, id)),
    async close() {
      await server.stop(true);
      ctx.engine.close();
      rmSync(ctx.dir, { recursive: true, force: true });
    },
  };
}

function fixtureApp(d: {
  ctx: ReturnType<typeof setup>;
  identity: UpgradeService["options"]["identity"];
  service: UpgradeService;
  coordinator: UpgradeCoordinator;
}) {
  return createApp({
    engine: d.ctx.engine,
    stopFile: join(d.ctx.home, "STOP"),
    auth: new ApiAuth("upgrade-fixture-token"),
    allowedOrigins: [],
    cdc: new ChangeBroadcaster(d.ctx.engine.store),
    activity: new ActivityHub(),
    accounts: {
      models: async () => [],
      providers: async () => [],
      connectKey: async () => undefined,
      startOauth: async () => {
        throw new Error("no fixture provider permitted");
      },
      oauthStatus: async () => {
        throw new Error("no fixture provider permitted");
      },
      completeOauth: async () => undefined,
    },
    identity: d.identity,
    upgrade: d.service,
    upgradeCoordinator: d.coordinator,
  });
}
