import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { Engine } from "./engine.js";

const PIPELINE = [
  "id: build",
  "steps:",
  "  - { id: build, kind: agent, bot: worker, prompt: build, resume: true }",
  "  - { id: check, kind: notify, needs: [build], with: { text: done } }",
].join("\n");

test("SIGKILL mid-run still completes the quest on a restarted engine", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-engine-kill-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  const dbPath = join(dir, "arise.db");
  const marker = join(dir, "running");
  mkdirSync(join(home, "bots"), { recursive: true });
  mkdirSync(join(home, "pipelines"), { recursive: true });
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(home, "bots", "worker.yaml"), "id: worker\nmodel: test/work\naccess: worktree-write\n");
  writeFileSync(join(home, "pipelines", "build.yaml"), PIPELINE);
  writeFileSync(join(home, "config.yaml"), "pipeline: build\n");
  const childSrc = join(import.meta.dir, ".engine-crash-child.ts");
  writeFileSync(
    childSrc,
    `import { writeFileSync } from "node:fs";
import { makeFakePorts } from "@arise/core";
import { Engine } from ${JSON.stringify(join(import.meta.dir, "./engine.ts"))};
const fake = makeFakePorts();
fake.agent.runAgent = async (a) => {
  a.onSession?.("sess-1");
  await new Promise(() => undefined);
};
const engine = new Engine({
  dbPath: ${JSON.stringify(dbPath)},
  ports: fake.ports,
  channels: [fake.channel],
  stopFile: ${JSON.stringify(join(dir, "STOP"))},
  home: ${JSON.stringify(home)},
  runtimeRegistry: fake.runtimeRegistry,
});
const rt = engine.registerRepo(${JSON.stringify(repo)});
const id = await engine.quest(rt.name, "interrupted", { pipeline: "build" });
engine.store.quests.patch(id, { session_id: "sess-1" });
engine.store.stepState.setMark(id, "@quest", "guidance", "keep going");
for (let i = 0; i < 200; i++) {
  if (engine.life.machine.state(id, "build") === "running") break;
  await Bun.sleep(10);
}
writeFileSync(${JSON.stringify(marker)}, id);
await new Promise(() => undefined);
`,
  );
  const errLog = join(dir, "child.err");
  const child = Bun.spawn([process.execPath, childSrc], {
    cwd: join(import.meta.dir, "../.."),
    stdout: "ignore",
    stderr: Bun.file(errLog),
  });
  const started = Date.now();
  let questId = "";
  while (Date.now() - started < 15_000) {
    try {
      questId = readFileSync(marker, "utf8").trim();
      if (questId !== "" && questId !== "starting") break;
    } catch {
      await Bun.sleep(20);
    }
  }
  if (questId.length === 0) {
    let err = "";
    try {
      err = readFileSync(errLog, "utf8");
    } catch {
      err = "no stderr";
    }
    throw new Error(`child did not start: ${err.slice(0, 2000)}`);
  }
  expect(questId.startsWith("error:")).toBe(false);
  child.kill("SIGKILL");
  await child.exited;
  await Bun.sleep(100);
  const fake = makeFakePorts({ fallback: { worker: "worker done" } });
  const engine = new Engine({
    dbPath,
    ports: fake.ports,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    runtimeRegistry: fake.runtimeRegistry,
  });
  engine.loadRepos();
  expect(engine.store.stepState.mark(questId, "@quest", "guidance")).toBe("keep going");
  await engine.recover();
  engine.startTimers();
  for (let i = 0; i < 50; i++) {
    engine.outbox.drain();
    await engine.worker.tick();
    await engine.runtimeOf(questId).dispatcher.idle();
    await engine.worker.idle();
    if (engine.store.quests.must(questId).completed === 1) break;
    await Bun.sleep(20);
  }
  expect(engine.store.quests.must(questId).completed).toBe(1);
  expect(engine.store.steps.list(questId).find((s) => s.step_id === "check")?.status).toBe("success");
  engine.close();
  try {
    unlinkSync(childSrc);
  } catch {
    undefined;
  }
}, 30_000);
