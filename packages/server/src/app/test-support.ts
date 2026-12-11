import { readProcessEnv } from "../boot/env.js";
import { createEnv } from "./env.js";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeOptions, type Telemetry, makeFakePorts } from "@arise/core";
import type { ProviderAuthPort as AccountsPort, TranscriptPort } from "@arise/sdk/ports";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import type { ServiceOptions } from "./options.js";
import { QuestService } from "./quest-service.js";
import { createApp, type HttpDeps } from "../http/app.js";
import { defaultOrigins } from "../http/origin.js";
import { ApiAuth } from "../http/auth.js";
import { Hono } from "hono";
import type { ProcessJanitor } from "../infra/process-janitor.js";

const fakeAccounts: AccountsPort = {
  models: () => Promise.resolve([{ ref: "anthropic/claude-haiku-5-5", provider: "anthropic", name: "Haiku" }]),
  providers: () => Promise.resolve([{ id: "anthropic", name: "Anthropic", connected: true, methods: [] }]),
  connectKey: () => Promise.resolve(),
  startOauth: () => Promise.resolve({ attemptId: "a1", url: "https://x.test", instructions: "", needsCode: false }),
  oauthStatus: () => Promise.resolve({ status: "pending" }),
  completeOauth: () => Promise.resolve(),
};

const SIMPLE = [
  "id: simple",
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      prompt: do {{title}}",
  "      agent: worker",
  "  - id: gate",
  "    needs:",
  "      - build",
  "    uses: approval",
  "    with:",
  "      message: ship?",
  "  - id: done",
  "    needs:",
  "      - gate",
  "    uses: channel.send",
  "    with:",
  "      message: shipped",
].join("\n");

export function setup(
  opts: FakeOptions = {},
  transcript?: TranscriptPort,
  extraFiles: Record<string, string> = {},
  hooks: {
    telemetry?: Telemetry;
    onRegistriesReload?: ServiceOptions["onRegistriesReload"];
    staticHandler?: HttpDeps["staticHandler"];
    repo?: ServiceOptions["ports"]["repo"];
    dbPath?: string;
    modules?: ServiceOptions["modules"];
    janitor?: ProcessJanitor;
    pendingForms?: ServiceOptions["pendingForms"];
    forms?: HttpDeps["forms"];
  } = {},
) {
  const { telemetry, onRegistriesReload, staticHandler } = hooks;
  const dir = mkdtempSync(join(tmpdir(), "arise-srv-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "agents", "worker.yaml"), "id: worker\nmodel: test/work\npermissions:\n  workspace: write\n");
  writeFileSync(join(home, "pipelines", "simple.yaml"), SIMPLE);
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\nmodel: test/default\nroutes:\n  - pipeline: simple\n");
  for (const [rel, text] of Object.entries(extraFiles)) {
    mkdirSync(join(home, rel, ".."), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  const repo = join(dir, "proj");
  mkdirSync(repo, { recursive: true });
  const fake = makeFakePorts(opts);
  const engine = new QuestService({
    dbPath: hooks.dbPath ?? ":memory:",
    ports: { ...fake.ports, repo: hooks.repo ?? fake.ports.repo },
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv(readProcessEnv()),
    runtimes: () => fake.runtimeRegistry,
    ...(hooks.pendingForms === undefined ? {} : { pendingForms: hooks.pendingForms }),
    ...(hooks.modules === undefined ? {} : { modules: hooks.modules }),
    ...(telemetry === undefined ? {} : { telemetry }),
    ...(onRegistriesReload === undefined ? {} : { onRegistriesReload }),
  });
  const rt = engine.config.registerRepo(repo);
  const cdc = new ChangeBroadcaster(engine.store);
  const auth = new ApiAuth("test-api-token");
  const activity = new ActivityHub();
  const rawApp = createApp({
    auth,
    engine,
    accounts: fakeAccounts,
    cdc,
    activity,
    allowedOrigins: defaultOrigins(7777),
    stopFile: join(dir, "STOP"),
    staticHandler,
    janitor: hooks.janitor,
    ...(hooks.forms === undefined ? {} : { forms: hooks.forms }),
    ...(transcript === undefined ? {} : { transcript }),
  });
  const app = new Hono()
    .use("*", async (c, next) => {
      c.req.raw.headers.set("authorization", "Bearer test-api-token");
      return await next();
    })
    .route("/", rawApp);
  return { engine, rt, repo, app, rawApp, auth, fake, dir, home, cdc, activity };
}
