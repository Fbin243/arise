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
  const starts: { repo: string | null; prompt: string; opts: Record<string, unknown> }[] = [];
  const run = {
    repo: undefined,
    engine: {
      commands: {
        start: (repo: string | null, prompt: string, opts: Record<string, unknown>) => {
          starts.push({ repo, prompt, opts });
          return Promise.resolve("q1");
        },
      },
    },
  } as unknown as ThenRun;
  await pipelinesCap(run).start({ pipeline: "p", prompt: "go", labels: { team: "support" } });
  await pipelinesCap(run).start({ pipeline: "p", prompt: "again", repo: "r1", facts: { a: 1 } });
  expect(starts).toEqual([
    { repo: null, prompt: "go", opts: { pipeline: "p", labels: { team: "support" } } },
    { repo: "r1", prompt: "again", opts: { pipeline: "p", facts: { a: 1 } } },
  ]);
});
