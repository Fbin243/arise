import { expect, test } from "bun:test";
import { eventsCap } from "./then-caps.js";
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
