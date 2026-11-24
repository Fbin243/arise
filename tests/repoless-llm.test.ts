import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts, RuntimeRegistry } from "@arise/core";
import { createLlmRuntime } from "@arise/adapters";
import { QuestService, createEnv } from "@arise/server";

const PIPELINE = [
  "id: classify",
  "steps:",
  "  - id: route",
  "    uses: agent",
  "    with:",
  "      agent: router",
  "      prompt: classify",
  "      outputs:",
  "        type: object",
  "        properties:",
  "          label:",
  "            type: string",
  "  - id: tell",
  "    uses: channel.send",
  "    needs:",
  "      - route",
  "    with:",
  '      message: "{{steps.route.outputs.label}}"',
].join("\n");

test("an agent with runtime llm runs in a pipeline that has no repository", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-llm-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "agents", "router.yaml"), "id: router\nmodel: test/fake\nruntime: llm\n");
  writeFileSync(join(home, "pipelines", "classify.yaml"), PIPELINE);
  writeFileSync(join(home, "config.yaml"), "configVersion: 2\n");
  const fake = makeFakePorts();
  const llm = createLlmRuntime({
    complete: async () => "",
    completeObject: async () => ({ label: "docs" }),
  });
  const runtimes = new RuntimeRegistry().register(llm);
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv(process.env),
    runtimes: () => runtimes,
  });
  const id = await engine.commands.start(null, "a docs ticket", { pipeline: "classify" });
  await engine.config.base.dispatcher.idle();
  const q = engine.store.quests.must(id);
  expect(q).toMatchObject({ repo_id: null, completed: 1 });
  expect(fake.notes.map((n) => n.text)).toContain("docs");
  engine.close();
});
