import { makeFakePorts } from "@arise/core";
import type { ProviderAuthPort as AccountsPort } from "@arise/sdk/ports";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEnv } from "../../app/env.js";
import { ModuleHost } from "../../app/module-host.js";
import { QuestService } from "../../app/quest-service.js";
import { ActivityHub } from "../../infra/activity.js";
import { ChangeBroadcaster } from "../../infra/cdc.js";
import { FileLog } from "../../infra/logger.js";
import { createApp } from "../app.js";
import { ApiAuth } from "../auth.js";
import { createWebhookApp } from "../webhooks.js";

const accounts: AccountsPort = {
  models: () => Promise.resolve([]),
  providers: () => Promise.resolve([]),
  connectKey: () => Promise.resolve(),
  startOauth: () => Promise.resolve({ attemptId: "", url: "", instructions: "", needsCode: false }),
  oauthStatus: () => Promise.resolve({ status: "pending" }),
  completeOauth: () => Promise.resolve(),
};

export async function setup(cronFiles: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arise-reg-api-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(join(home, "cron"), { recursive: true });
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
  writeFileSync(join(repo, ".arise", "config.yaml"), "configVersion: 1\n");
  for (const [id, raw] of Object.entries(cronFiles)) writeFileSync(join(home, "cron", `${id}.yaml`), raw);
  const fake = makeFakePorts();
  const integrations = new ModuleHost({ env: (n) => (n === "GITHUB_TOKEN" ? "test" : process.env[n]) });
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    stopFile: join(dir, "STOP"),
    home,
    modules: integrations,
    env: createEnv(process.env),
    runtimes: () => fake.runtimeRegistry,
  });
  const rt = engine.config.registerRepo(repo);
  const log = new FileLog(join(home, "logs", "daemon.log"));
  const app = createApp({
    auth: new ApiAuth("test-api-token"),
    engine,
    accounts: accounts,
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: join(dir, "STOP"),
    integrations,
    log,
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { authorization: "Bearer test-api-token", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  return { dir, home, repo, engine, rt, app: createWebhookApp(engine), call, log, fake };
}
