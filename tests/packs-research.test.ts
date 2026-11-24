import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLlmRuntime } from "@arise/adapters";
import { ACP_RESEARCH_AGENT } from "./fixtures/acp-research-agent.js";
import { type Rig, E2E_TIMEOUT_MS, PYTHON, bootExample, readEnv, skewedClock, startApi, stepStates } from "./examples-support.js";

interface Turn {
  event: string;
  topic: string;
  cwd?: string;
}

const PACK = "arise-examples/research";
const full = (name: string) => `${PACK}:${name}`;
const CONFIG = [
  "configVersion: 1",
  "limits:",
  "  maxConcurrent: 8",
  "  semaphores:",
  "    model:",
  "      research-agent/deep: 2",
  "",
].join("\n");
const synthesisPrompts: string[] = [];

function shim(): { bin: string; log: string } {
  const bin = mkdtempSync(join(tmpdir(), "arise-research-bin-"));
  const log = join(bin, "agent.log");
  writeFileSync(log, "");
  const path = join(bin, "research-agent");
  writeFileSync(
    path,
    `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dir, "fixtures/acp-research-agent.ts")}" --log "${log}" "$@"\n`,
  );
  chmodSync(path, 0o755);
  return { bin, log };
}

function turns(log: string): Turn[] {
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Turn);
}

function peak(all: Turn[]): number {
  let now = 0;
  let most = 0;
  for (const turn of all) {
    now += turn.event === "start" ? 1 : -1;
    most = Math.max(most, now);
  }
  return most;
}

function nextWatchRun(rig: Rig): number {
  const runs = rig.engine.store.jobs.due(Date.now() + 365 * 86_400_000).filter((job) => job.kind === "watch.run");
  const first = runs.map((job) => job.runAt).sort((a, b) => a - b)[0];
  if (first === undefined) throw new Error("the feed watch is not scheduled");
  return first;
}

describe.skipIf(PYTHON === null)("multi-agent research installed from the sample pack (watcher, trigger, pipeline.call, map, acp)", () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    for (const stop of cleanup.splice(0)) stop();
  });

  test(
    "a feed watch drives bounded research quests and a trigger chains the synthesis on quest.completed",
    async () => {
      expect(ACP_RESEARCH_AGENT).toBe(true);
      synthesisPrompts.length = 0;
      const agent = shim();
      const items = [
        { id: "a", title: "pricing" },
        { id: "b", title: "support" },
        { id: "c", title: "security" },
        { id: "d", title: "roadmap" },
      ];
      const feed = startApi(() => ({ items }));
      const llm = createLlmRuntime({
        complete: async (prompt) => {
          synthesisPrompts.push(prompt);
          return `Briefing ${String(synthesisPrompts.length)}`;
        },
        completeObject: async (prompt) => {
          const topic = /^Topic: (.*)$/m.exec(prompt)?.[1] ?? "";
          return { topic, summary: `Summary of ${topic}` };
        },
      });
      const rig = await bootExample({
        example: "research",
        packs: ["research"],
        config: CONFIG,
        runtimes: [llm],
        env: { PATH: `${agent.bin}:${readEnv("PATH")}`, RESEARCH_AGENT_KEY: "agent-key" },
      });
      const clock = skewedClock();
      cleanup.push(clock.restore, () => rig.close(), feed.stop);
      rig.env.set("ARISE_API_URL", rig.url);
      const { engine } = rig;
      const quests = () => engine.store.quests.all();
      const completed = () => quests().filter((q) => q.completed === 1).length;
      const byPipeline = (name: string) => quests().filter((q) => q.pipeline === full(name));

      const added = await rig.post("/api/watches", { watcher: "research.feed", params: { url: `${feed.url}/feed` } });
      expect(added.status).toBe(200);

      clock.jumpTo(nextWatchRun(rig) + 1000);
      await rig.until(() => completed() === 6, "the first poll to finish research and synthesis");
      expect(byPipeline("research")).toHaveLength(1);
      expect(byPipeline("research-topic")).toHaveLength(4);
      expect(byPipeline("synthesis")).toHaveLength(1);
      expect(quests().every((q) => q.repo_id === null)).toBe(true);

      const [research] = byPipeline("research");
      const researchId = research?.id ?? "";
      expect(engine.store.facts.all(researchId)["topics"]).toEqual(["pricing", "support", "security", "roadmap"]);
      expect(engine.store.labels.all(researchId)).toEqual({ team: "research" });
      expect(engine.store.links.callChildrenOf(researchId)).toHaveLength(4);
      const fan = engine.store.outputs.all(researchId)["research"] as { count: number; items: { result: Record<string, unknown> }[] };
      expect(fan.count).toBe(4);
      expect(fan.items.map((item) => item.result)).toEqual([
        { topic: "pricing", summary: "Summary of pricing" },
        { topic: "support", summary: "Summary of support" },
        { topic: "security", summary: "Summary of security" },
        { topic: "roadmap", summary: "Summary of roadmap" },
      ]);
      const children = byPipeline("research-topic").map((q) => stepStates(engine, q.id));
      expect(children.every((s) => s["gather"] === "succeeded" && s["edit"] === "succeeded")).toBe(true);

      const timelines = quests().flatMap((q) => engine.store.questEvents.list(q.id).map((e) => e.kind));
      expect(timelines).not.toContain("retry");
      expect(timelines).not.toContain("resumed");

      const first = turns(agent.log);
      expect(
        first
          .filter((t) => t.event === "start")
          .map((t) => t.topic)
          .sort(),
      ).toEqual(["pricing", "roadmap", "security", "support"]);
      expect(peak(first)).toBe(2);
      const workspaces = join(realpathSync(rig.home), "workspaces");
      const dirs = first.flatMap((t) => (t.cwd === undefined ? [] : [t.cwd]));
      expect(dirs).toHaveLength(4);
      expect(dirs.every((dir) => dir.startsWith(`${workspaces}/`))).toBe(true);
      expect(rig.fake.scratch.removed.length).toBeGreaterThanOrEqual(4);

      const [synthesis] = byPipeline("synthesis");
      expect(engine.store.facts.all(synthesis?.id ?? "")["source"]).toBe(researchId);
      expect(synthesisPrompts).toHaveLength(1);
      for (const topic of ["pricing", "support", "security", "roadmap"]) expect(synthesisPrompts[0]).toContain(`Summary of ${topic}`);
      const out = join(rig.home, "hooks", "output", synthesis?.id ?? "");
      expect(readFileSync(join(out, readdirSync(out)[0] ?? ""), "utf8")).toContain("Briefing 1");

      items.push({ id: "e", title: "pricing follow-up" });
      clock.jumpTo(nextWatchRun(rig) + 1000);
      await rig.until(() => completed() === 9, "the second poll to finish");
      expect(byPipeline("research")).toHaveLength(2);
      expect(byPipeline("synthesis")).toHaveLength(2);
      expect(synthesisPrompts[1]).toContain("Summary of pricing follow-up");
      expect(synthesisPrompts[1]).not.toContain("Summary of roadmap");

      clock.jumpTo(nextWatchRun(rig) + 1000);
      await rig.pump();
      await rig.pump();
      await rig.pump();
      expect(quests()).toHaveLength(9);
      expect(engine.store.jobs.failed()).toEqual([]);
      expect(engine.store.events.bus(["custom.research.topics"], 0)).toHaveLength(2);
    },
    E2E_TIMEOUT_MS,
  );
});
