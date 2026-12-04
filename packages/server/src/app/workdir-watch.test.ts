import { expect, jest, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchWorkdir } from "./workdir-watch.js";

test("visible-directory watchers debounce changes and stop cleanly", () => {
  let count = 0;
  const errors: Error[] = [];
  const events = new EventEmitter();
  const handle = Object.assign(events, { close: jest.fn() });
  jest.useFakeTimers();
  const close = watchWorkdir(
    ["/visible"],
    {
      changed: () => count++,
      failed: (error) => errors.push(error),
    },
    (_path, _options, changed) => {
      events.on("change", changed);
      return handle;
    },
  );
  try {
    events.emit("change");
    jest.advanceTimersByTime(200);
    events.emit("change");
    jest.advanceTimersByTime(249);
    expect(count).toBe(0);
    jest.advanceTimersByTime(1);
    expect(count).toBe(1);
    const error = new Error("Directory watch failed");
    events.emit("error", error);
    expect(errors).toEqual([error]);
    events.emit("change");
    close();
    events.emit("change");
    jest.advanceTimersByTime(350);
    expect(count).toBe(1);
    expect(handle.close).toHaveBeenCalledTimes(1);
  } finally {
    close();
    jest.useRealTimers();
  }
});

test("a missing watched directory reports failure for polling fallback", () => {
  const errors: Error[] = [];
  const close = watchWorkdir(["/nonexistent/arise-watch"], {
    changed: () => {
      throw new Error("unexpected change");
    },
    failed: (error) => errors.push(error),
  });
  close();
  expect(errors).toHaveLength(1);
});

test("process-wide watcher capacity is bounded and cleanup releases it exactly once", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-watch-cap-"));
  const errors: Error[] = [];
  const listener = {
    changed: () => {
      throw new Error("unexpected");
    },
    failed: (error: Error) => errors.push(error),
  };
  const close = Array.from({ length: 4 }, () =>
    watchWorkdir(
      Array.from({ length: 64 }, () => dir),
      listener,
    ),
  );
  const rejected = watchWorkdir([dir], listener);
  expect(errors.at(-1)?.message).toBe("watch capacity reached");
  for (const stop of close) {
    stop();
    stop();
  }
  rejected();
  errors.length = 0;
  const accepted = watchWorkdir([dir], listener);
  accepted();
  expect(errors).toEqual([]);
});
