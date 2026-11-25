import { expect, test } from "bun:test";
import { eventsCap, pipelinesCap } from "./then-caps.js";
import type { ThenRun } from "./then-caps.js";

test("events cap counts successful emits", () => {
  const bag = { events: 0, lines: [] as string[] };
  const run = {
    source: "cron:job",
    engine: { bus: { emit: () => ({}) } },
  } as unknown as ThenRun;
  expect(eventsCap(run, bag).emit("custom.x", { n: 1 })).toBe(true);
  expect(bag.events).toBe(1);
});

test("pipeline.start from then runs repo-less and keeps labels", async () => {
  const starts: Record<string, unknown>[] = [];
  const run = {
    repo: undefined,
    source: "cron:job",
    engine: {
      requests: {
        start: (input: Record<string, unknown>) => {
          starts.push(input);
          return Promise.resolve("q1");
        },
      },
    },
  } as unknown as ThenRun;
  await pipelinesCap(run).start({ pipeline: "p", prompt: "go", labels: { team: "support" } });
  await pipelinesCap(run).start({ pipeline: "p", prompt: "again", repo: "r1", facts: { a: 1 } });
  expect(starts).toEqual([
    { text: "go", source: "cron:job", pipeline: "p", labels: { team: "support" } },
    { text: "again", source: "cron:job", pipeline: "p", repo: "r1", facts: { a: 1 } },
  ]);
  await pipelinesCap(run).start({ prompt: "unrouted" });
  expect(starts.at(-1)).toEqual({ text: "unrouted", source: "cron:job" });
});
