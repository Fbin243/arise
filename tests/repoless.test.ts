import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { QuestService, createEnv } from "@arise/server";

const PIPELINE = [
  "id: writer",
  "steps:",
  "  - id: write",
  "    uses: agent",
  "    with:",
  "      agent: scribe",
  "      prompt: write the report",
  "  - id: check",
  "    uses: script",
  "    needs:",
  "      - write",
  "    with:",
  "      shell: test -f report.txt",
  "  - id: tell",
  "    uses: channel.send",
  "    needs:",
  "      - check",
  "    with:",
  "      message: done",
].join("\n");

function rig(config: string) {
  const dir = mkdtempSync(join(tmpdir(), "arise-repoless-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "agents"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  writeFileSync(join(home, "agents", "scribe.yaml"), "id: scribe\nmodel: test/model\npermissions:\n  workspace: write\n");
  writeFileSync(join(home, "pipelines", "writer.yaml"), PIPELINE);
  writeFileSync(join(home, "config.yaml"), config);
  const fake = makeFakePorts();
  const written: string[] = [];
  const runAgent = fake.agent.runAgent.bind(fake.agent);
  fake.agent.runAgent = async (a) => {
    writeFileSync(join(a.directory, "report.txt"), "hello from the agent\n");
    written.push(a.directory);
    return runAgent(a);
  };
  const checked: string[] = [];
  fake.ports.shell.run = async (cwd, commands) => {
    checked.push(readFileSync(join(cwd, "report.txt"), "utf8"));
    return { ok: commands.length > 0, summary: "ok", results: [] };
  };
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv(process.env),
    runtimes: () => fake.runtimeRegistry,
  });
  return { engine, fake, home, written, checked };
}

test("a pipeline without a repo runs end to end: the agent writes into a temporary directory that is removed afterwards", async () => {
  const t = rig("configVersion: 2\n");
  const id = await t.engine.commands.start(null, "report please", { pipeline: "writer" });
  await t.engine.config.base.dispatcher.idle();
  const q = t.engine.store.quests.must(id);
  expect(q).toMatchObject({ repo_id: null, ref: null, completed: 1 });
  expect(t.written).toEqual([join(t.home, "workspaces", id)]);
  expect(t.checked).toEqual(["hello from the agent\n"]);
  expect(existsSync(join(t.home, "workspaces", id))).toBe(false);
  expect(t.fake.calls).not.toContain("ws:create");
  expect(t.fake.calls).not.toContain("ws:commit");
  expect(t.fake.notes.map((n) => n.text)).toContain("done");
  expect(t.engine.store.questEvents.list(id).at(-1)?.kind).toBe("quest.completed");
  t.engine.close();
});

test("workspace.keep leaves the produced files in place", async () => {
  const t = rig("configVersion: 2\nworkspace:\n  keep: true\n");
  const id = await t.engine.commands.start(null, "report please", { pipeline: "writer" });
  await t.engine.config.base.dispatcher.idle();
  expect(readFileSync(join(t.home, "workspaces", id, "report.txt"), "utf8")).toBe("hello from the agent\n");
  t.engine.close();
});
