import { expect, test } from "bun:test";
import { watchProcess } from "./process-watch.js";

test("slow identity observations cannot create an overdue interval backlog", () => {
  let elapsed = 0;
  let checks = 0;
  const pending: { at: number; run: () => void }[] = [];
  const stop = watchProcess(
    () => {
      checks++;
      elapsed += 3000;
      expect(pending).toHaveLength(0);
    },
    {
      after(run, delay) {
        const job = { at: elapsed + delay, run };
        pending.push(job);
        return () => {
          const index = pending.indexOf(job);
          if (index >= 0) pending.splice(index, 1);
        };
      },
    },
  );
  for (let index = 0; index < 2; index++) {
    const job = pending.shift();
    if (job === undefined) throw new Error("missing observation");
    elapsed = job.at;
    job.run();
    expect(pending[0]?.at).toBe(elapsed + 1000);
  }
  expect(checks).toBe(2);
  expect(elapsed).toBe(8000);
  const queued = pending[0];
  stop();
  expect(pending).toHaveLength(0);
  queued?.run();
  expect(checks).toBe(2);
});

test("stopping during an observation never rearms the watcher", () => {
  let callback: (() => void) | undefined;
  let scheduled = 0;
  const stop = watchProcess(
    () => {
      stop();
    },
    {
      after(run) {
        scheduled++;
        callback = run;
        return () => {
          callback = undefined;
        };
      },
    },
  );
  callback?.();
  expect(scheduled).toBe(1);
  expect(callback).toBeUndefined();
  stop();
  expect(scheduled).toBe(1);
});
