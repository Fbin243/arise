import { describe, expect, it } from "bun:test";
import { type Rig, atTime, makeRig, sleep } from "./support.js";

const QUICK = [
  "id: quick",
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      prompt: build {{title}}",
  "      agent: worker",
  "  - id: tell",
  "    needs:",
  "      - build",
  "    uses: channel.send",
  "    with:",
  "      message: done",
].join("\n");

const NIGHTLY = [
  "schedule: every 1m",
  "then:",
  "  uses: pipeline.start",
  "  with:",
  "    pipeline: quick",
  "    repo: proj",
  "    prompt: nightly run",
].join("\n");

const TICKETS = [
  "description: ticket watcher",
  "schedule: every 30s",
  "params:",
  "  - name: project",
  "    required: true",
  "then:",
  "  uses: script",
  "  with:",
  "    run: tickets.sh",
  "expires: 10m",
].join("\n");

const START = JSON.stringify({
  state: { seen: 1 },
  events: [{ name: "custom.ticket", payload: { id: 7 }, key: "t7" }],
  start: [{ prompt: "triage ticket 7", pipeline: "quick", repo: "proj", dedupeKey: "t7" }],
});

function noteRuns(rig: Rig, key: string): void {
  for (const r of rig.engine.automation.cron.runs(key).reverse()) rig.log.push(`cron run ${r.trigger} ${r.status}: ${r.detail}`);
}

const WATCH_FILES = { "pipelines/quick.yaml": QUICK, "cron/tickets.yaml": TICKETS };

function addWatch(rig: Rig): string {
  const added = rig.engine.automation.watches.add({
    watcherId: "tickets",
    params: { project: "p1" },
    origin: "agent",
    everyMs: 30_000,
    expiresAt: Date.now() + 600_000,
  });
  expect(added.created).toBe(true);
  return added.instance.id;
}

function noteWatchRuns(rig: Rig, id: string): void {
  for (const r of rig.engine.automation.watches.records.runs(id, 10).reverse())
    rig.log.push(`watch run ${r.status}: ${r.detail.replaceAll("\n", " / ")}`);
}

async function runJobs(rig: Rig): Promise<void> {
  rig.engine.outbox.drain();
  await rig.engine.worker.tick();
  await rig.engine.automation.watches.idle();
  await sleep(40);
}

describe("behavior: triggers", () => {
  it("starts a quest from a cron job when its schedule fires", async () => {
    const rig = makeRig({ tree: { "pipelines/quick.yaml": QUICK, "cron/nightly.yaml": NIGHTLY } });
    const t0 = Date.now();
    expect(rig.engine.automation.cron.tick(t0)).toEqual([]);
    expect(rig.engine.automation.cron.tick(t0 + 61_000)).toEqual(["nightly"]);
    await rig.settle();
    noteRuns(rig, "nightly");
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.all()).toHaveLength(1);
  });

  it("starts a quest from a watch run and starts again once the first quest ended", async () => {
    const rig = makeRig({ tree: WATCH_FILES, script: () => ({ stdout: START }) });
    const id = addWatch(rig);
    await rig.settle();
    await atTime(Date.now() + 31_000, () => rig.settle());
    noteWatchRuns(rig, id);
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.all()).toHaveLength(2);
  });

  it("dedupes a watch start while the first quest is still running", async () => {
    const rig = makeRig({
      tree: WATCH_FILES,
      script: () => ({ stdout: START }),
      agentBehavior: (call) => (call === 1 ? "hang" : undefined),
    });
    const id = addWatch(rig);
    await runJobs(rig);
    await atTime(Date.now() + 31_000, () => runJobs(rig));
    noteWatchRuns(rig, id);
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.all()).toHaveLength(1);
  });
});
