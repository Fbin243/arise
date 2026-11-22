import { readProcessEnv } from "../boot/env.js";
import { createEnv } from "./env.js";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeOptions, type Telemetry, makeFakePorts } from "@arise/core";
import type { ProviderAuthPort as AccountsPort, TranscriptPort } from "@arise/sdk/ports";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { QuestService } from "./quest-service.js";
import { createApp } from "../http/app.js";
import { defaultOrigins } from "../http/origin.js";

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
  "  - { id: build, kind: agent, bot: worker, prompt: 'do {{title}}' }",
  "  - { id: gate, kind: approval, needs: [build], with: { text: 'ship?' } }",
  "  - { id: done, kind: notify, needs: [gate], with: { text: shipped } }",
].join("\n");

export function setup(opts: FakeOptions = {}, transcript?: TranscriptPort, extraFiles: Record<string, string> = {}, telemetry?: Telemetry) {
  const dir = mkdtempSync(join(tmpdir(), "arise-srv-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "bots"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "bots", "worker.yaml"), "id: worker\nmodel: test/work\naccess: worktree-write\n");
  writeFileSync(join(home, "pipelines", "simple.yaml"), SIMPLE);
  writeFileSync(join(home, "config.yaml"), "pipeline: simple\n");
  for (const [rel, text] of Object.entries(extraFiles)) {
    mkdirSync(join(home, rel, ".."), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  const repo = join(dir, "proj");
  mkdirSync(repo, { recursive: true });
  const fake = makeFakePorts(opts);
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv(readProcessEnv()),
    runtimes: () => fake.runtimeRegistry,
    ...(telemetry === undefined ? {} : { telemetry }),
  });
  const rt = engine.config.registerRepo(repo);
  const cdc = new ChangeBroadcaster(engine.store);
  const app = createApp({
    engine,
    accounts: fakeAccounts,
    cdc,
    activity: new ActivityHub(),
    allowedOrigins: defaultOrigins(7777),
    stopFile: join(dir, "STOP"),
    ...(transcript === undefined ? {} : { transcript }),
  });
  return { engine, rt, repo, app, fake, dir, home };
}
