import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../store/index.js";
import { QUEST_SCOPE } from "../store/reserved-keys.js";
import { leasedText } from "./crash-child.js";
import { JOB_QUEST_RUN } from "./kinds.js";
import { JobWorker } from "./worker.js";

test("SIGKILL while a job is leased reclaims it and keeps guidance", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-kill-"));
  const file = join(dir, "arise.db");
  const marker = join(dir, "leased");
  const childSrc = join(dir, "child.ts");
  writeFileSync(
    childSrc,
    `import { writeFileSync } from "node:fs";
import { Store } from ${JSON.stringify(join(import.meta.dir, "../store/index.ts"))};
import { QUEST_SCOPE } from ${JSON.stringify(join(import.meta.dir, "../store/reserved-keys.ts"))};
import { JOB_QUEST_RUN } from ${JSON.stringify(join(import.meta.dir, "./kinds.ts"))};
import { JobWorker } from ${JSON.stringify(join(import.meta.dir, "./worker.ts"))};
const store = new Store(${JSON.stringify(file)});
store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
store.stepState.setMark("q", QUEST_SCOPE, "guidance", "keep going");
store.stepState.setMark("q", QUEST_SCOPE, "continuing", { halted: true });
const worker = new JobWorker(store, { [JOB_QUEST_RUN]: async () => { writeFileSync(${JSON.stringify(marker)}, "leased"); await new Promise(() => undefined); } }, { owner: "child", leaseMs: 30_000 });
worker.enqueue({ kind: JOB_QUEST_RUN, payload: { questId: "q" }, dedupeKey: "quest:q:run" });
await worker.tick();
`,
  );
  const child = Bun.spawn(["bun", childSrc], { stdout: "ignore", stderr: "ignore" });
  const started = Date.now();
  while (Date.now() - started < 10_000) {
    try {
      if (readFileSync(marker, "utf8") === leasedText()) break;
    } catch {
      await Bun.sleep(20);
    }
  }
  expect(readFileSync(marker, "utf8")).toBe(leasedText());
  child.kill("SIGKILL");
  await child.exited;
  const second = new Store(file);
  expect(second.stepState.mark("q", QUEST_SCOPE, "guidance")).toBe("keep going");
  expect(second.stepState.mark("q", QUEST_SCOPE, "continuing")).toEqual({ halted: true });
  const ran: string[] = [];
  const recovered = new JobWorker(
    second,
    {
      [JOB_QUEST_RUN]: async (job) => {
        const id = job.payload["questId"];
        if (typeof id === "string") ran.push(id);
      },
    },
    { now: () => Date.now() + 60_000, owner: "parent" },
  );
  expect(await recovered.tick(Date.now() + 60_000)).toHaveLength(1);
  expect(ran).toEqual(["q"]);
  expect(second.jobs.due(Date.now() + 90_000)).toEqual([]);
  second.close();
});
