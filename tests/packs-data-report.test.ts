import { afterEach, describe, expect, test } from "bun:test";
import { scriptedRuntime } from "./fixtures/scripted-runtime.js";
import {
  type Api,
  E2E_TIMEOUT_MS,
  type Recorder,
  type Rig,
  PYTHON,
  bootExample,
  sleep,
  startApi,
  startRecorder,
  stepStates,
} from "./examples-support.js";

const PACK = "arise-examples/data-report";
const CRON = `${PACK}:daily-report`;
const PIPELINE = `${PACK}:sales-report`;
const prompts: string[] = [];
const flight = { now: 0, peak: 0 };

async function runAt<T>(clock: number, work: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => clock;
  try {
    return await work();
  } finally {
    Date.now = real;
  }
}

describe.skipIf(PYTHON === null)(
  "periodic data report installed from the sample pack (cron, file action, map, agent, email channel)",
  () => {
    const cleanup: (() => void)[] = [];
    afterEach(() => {
      for (const stop of cleanup.splice(0)) stop();
    });

    async function start(): Promise<{ rig: Rig; mail: Recorder; setDay: (day: number) => void }> {
      prompts.length = 0;
      flight.now = 0;
      flight.peak = 0;
      let day = 1;
      const api: Api = startApi(async (url) => {
        flight.now += 1;
        flight.peak = Math.max(flight.peak, flight.now);
        await sleep(150);
        flight.now -= 1;
        const region = url.searchParams.get("region") ?? "";
        const orders = region.length + day;
        return { rows: Array.from({ length: orders }, () => ({ amount: 10.5 * day })) };
      });
      const mail = startRecorder();
      const runtime = scriptedRuntime(async ({ prompt }) => {
        prompts.push(prompt);
        return `Daily sales\nRevenue summary for run ${String(prompts.length)}`;
      });
      const rig = await bootExample({
        example: "data-report",
        packs: ["data-report"],
        runtimes: [runtime],
        env: {
          REPORT_API_URL: api.url,
          EMAIL_API_URL: mail.url,
          EMAIL_API_KEY: "mail-key",
          REPORT_RECIPIENTS: "boss@example.com,team@example.com",
        },
      });
      cleanup.push(() => rig.close(), mail.stop, api.stop);
      return { rig, mail, setDay: (next) => (day = next) };
    }

    test(
      "three scheduled runs each fetch per region in parallel, summarise and email",
      async () => {
        const { rig, mail, setDay } = await start();
        const { engine } = rig;
        const done = () => engine.store.quests.all().filter((q) => q.completed === 1).length;
        for (let run = 1; run <= 3; run++) {
          setDay(run);
          const due = engine.store.jobs.byDedupe(`cron:${CRON}`)?.runAt;
          if (due === undefined) throw new Error("the daily report is not scheduled");
          await runAt(due + 1000, () => rig.until(() => done() === run, `report run ${String(run)}`));
        }

        const quests = engine.store.quests.all();
        expect(quests).toHaveLength(3);
        expect(quests.every((q) => q.pipeline === PIPELINE && q.repo_id === null)).toBe(true);
        expect(engine.automation.cron.runs(CRON).filter((r) => r.status === "success")).toHaveLength(3);
        expect(engine.store.jobs.failed()).toEqual([]);

        const first = quests[quests.length - 1];
        const outputs = engine.store.outputs.all(first?.id ?? "");
        expect(outputs["fetch"]).toEqual({
          count: 3,
          items: [
            { region: "emea", orders: 5, revenue: 52.5 },
            { region: "apac", orders: 5, revenue: 52.5 },
            { region: "amer", orders: 5, revenue: 52.5 },
          ],
        });
        expect(stepStates(engine, first?.id ?? "")).toEqual({ fetch: "succeeded", summarize: "succeeded", email: "succeeded" });
        expect(flight.peak).toBe(2);
        expect(prompts).toHaveLength(3);
        expect(prompts[0]).toContain('"region":"emea","orders":5,"revenue":52.5');
        expect(prompts[2]).toContain('"region":"amer","orders":7');

        expect(mail.posts.map((p) => p.path)).toEqual(["/send", "/send", "/send"]);
        expect(mail.posts[0]?.body).toMatchObject({
          to: ["boss@example.com", "team@example.com"],
          subject: "Daily sales",
          text: "Daily sales\nRevenue summary for run 1",
          kind: "report.daily",
        });
        expect(mail.posts[0]?.headers["authorization"]).toBe("Bearer mail-key");
      },
      E2E_TIMEOUT_MS,
    );
  },
);
