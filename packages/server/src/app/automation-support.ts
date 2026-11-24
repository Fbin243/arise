import { readProcessEnv } from "../boot/env.js";
import { createEnv } from "./env.js";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createScriptRunner } from "@arise/adapters";
import { makeFakePorts } from "@arise/core";
import type { AgentRunArgs } from "@arise/sdk/ports";
import { QuestService } from "./quest-service.js";

export const pump = async (engine: QuestService) => {
  engine.outbox.drain();
  await engine.worker.tick(Date.now() + 1000);
  await engine.worker.idle();
};

export const BUN = "#!/usr/bin/env bun\nconst req = JSON.parse(await Bun.stdin.text());\n";

export function setup(files: Record<string, string>, db?: { dbPath: string; dir: string }) {
  const dir = db?.dir ?? mkdtempSync(join(tmpdir(), "arise-auto-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  mkdirSync(repo, { recursive: true });
  const defaults: Record<string, string> = {
    "config.yaml": "configVersion: 1\n",
    "agents/worker.yaml": "id: worker\nmodel: test/default\npermissions:\n  workspace: read\n",
  };
  for (const [rel, text] of Object.entries({ ...defaults, ...files })) {
    const path = join(home, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    if (rel.startsWith("scripts/")) chmodSync(path, 0o755);
  }
  const fake = makeFakePorts({ fallback: { worker: "agent says hi" } });
  const agents: AgentRunArgs[] = [];
  const ports = {
    ...fake.ports,
    script: createScriptRunner(() => readProcessEnv()),
  };
  const runAgent = fake.agent.runAgent.bind(fake.agent);
  fake.agent.runAgent = (a: AgentRunArgs) => {
    agents.push(a);
    return runAgent(a);
  };
  const engine = new QuestService({
    dbPath: db?.dbPath ?? ":memory:",
    ports,
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv(readProcessEnv()),
    runtimes: () => fake.runtimeRegistry,
  });
  engine.config.registerRepo(repo);
  return { engine, home, dir, agents, fake };
}

export const rowsOf = (engine: QuestService, id: string) =>
  engine.store.webhookDeliveries
    .list(id, 1000)
    .reverse()
    .map((r) => ({ status: r.status, detail: r.detail }));
