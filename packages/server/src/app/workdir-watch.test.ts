import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchWorkdir } from "./workdir-watch.js";

test("visible-directory watchers debounce changes and stop cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-watch-"));
  let count = 0;
  const errors: Error[] = [];
  let changed: (() => void) | undefined;
  const observed = new Promise<void>((resolve) => {
    changed = resolve;
  });
  const close = watchWorkdir([dir], {
    changed: () => {
      count++;
      changed?.();
    },
    failed: (error) => errors.push(error),
  });
  try {
    for (let n = 0; n < 5; n++) writeFileSync(join(dir, "a.txt"), String(n));
    await observed;
    expect(count).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    close();
  }
  writeFileSync(join(dir, "a.txt"), "after close");
  await Bun.sleep(350);
  expect(count).toBe(1);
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
