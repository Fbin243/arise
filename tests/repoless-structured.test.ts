import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts, RuntimeRegistry } from "@arise/core";
import { scriptedRuntime } from "./fixtures/scripted-runtime.js";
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

test("a structured agent runs in a pipeline that has no repository", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-structured-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "agents", "router.yaml"), "id: router\nmodel: test/fake\nruntime: opencode\n");
  writeFileSync(join(home, "pipelines", "classify.yaml"), PIPELINE);
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  const fake = makeFakePorts();
  const runtimes = new RuntimeRegistry().register(scriptedRuntime(async () => ({ label: "docs" })));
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
