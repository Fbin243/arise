import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { RegistryWatch } from "./registry-watch.js";

const DIRECTORIES = ["watchers", "pipelines", "cron", "actions", "events"];
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function until(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 1800;
  while (!predicate() && performance.now() < deadline) await Bun.sleep(10);
  expect(predicate()).toBe(true);
}

function fixture(options: Partial<ConstructorParameters<typeof RegistryWatch>[0]> = {}, directories = DIRECTORIES) {
  const home = mkdtempSync(join(tmpdir(), "arise-registry-watch-"));
  for (const dir of directories) mkdirSync(join(home, dir));
  const batches: string[][] = [];
  const errors: unknown[] = [];
  const watcher = new RegistryWatch({
    home,
    reload: (files) => batches.push(files),
    report: (_path, error) => errors.push(error),
    ...options,
  });
  cleanups.push(
    () => rmSync(home, { recursive: true, force: true }),
    () => watcher.stop(),
  );
  return { home, batches, errors, watcher };
}

test("observes YAML creation, editing and deletion in all five directories", async () => {
  const { home, batches, errors } = fixture();
  const files = DIRECTORIES.map((dir, i) => `${dir}/definition.${i % 2 === 0 ? "yaml" : "yml"}`).sort();
  for (const file of files) writeFileSync(join(home, file), "{}");
  await until(() => batches.length === 1);
  for (const file of files) writeFileSync(join(home, file), "{enabled: false}");
  await until(() => batches.length === 2);
  for (const file of files) rmSync(join(home, file));
  await until(() => batches.length === 3);
  expect(batches).toEqual([files, files, files]);
  expect(errors).toEqual([]);
});

test("ten writes within 100ms yield one reload with no delayed duplicate", async () => {
  const { home, batches } = fixture();
  const start = performance.now();
  for (let i = 0; i < 10; i++) writeFileSync(join(home, `watchers/w${String(i)}.yaml`), "{}");
  expect(performance.now() - start).toBeLessThan(100);
  await until(() => batches.length > 0);
  expect(performance.now() - start).toBeLessThan(2000);
  await Bun.sleep(1100);
  expect(batches).toHaveLength(1);
  expect(batches[0]).toHaveLength(10);
});

test("sustained writes cannot postpone reload until they stop", async () => {
  const { home, batches } = fixture();
  const start = performance.now();
  const timer = setInterval(() => writeFileSync(join(home, "events/pulse.yml"), String(performance.now())), 80);
  try {
    await until(() => batches.length > 0);
    expect(batches[0]).toEqual(["events/pulse.yml"]);
    expect(performance.now() - start).toBeLessThan(1800);
  } finally {
    clearInterval(timer);
  }
});

test("attaches to newly created and replaced directories, and observes atomic file saves", async () => {
  const { home, batches } = fixture({}, []);
  const dir = join(home, "actions");
  mkdirSync(dir);
  writeFileSync(join(dir, "demo.action.yml"), "{}");
  await until(() => batches.length > 0);
  expect(batches[0]).toContain("actions");
  renameSync(dir, join(home, "old-actions"));
  mkdirSync(dir);
  await until(() => batches.length > 1);
  writeFileSync(join(dir, ".editor.yaml"), "{}");
  renameSync(join(dir, ".editor.yaml"), join(dir, "demo.action.yml"));
  await until(() => batches.length > 2);
  expect(batches[2]).toEqual(["actions/demo.action.yml"]);
});

test("ignores unrelated paths and editor temps and cancels an already queued reload", async () => {
  const { home, batches, watcher } = fixture();
  mkdirSync(join(home, "agents"));
  mkdirSync(join(home, "project"));
  for (const file of ["agents/a.yaml", "config.yaml", "project/a.yml", "watchers/readme", "actions/.temp.yaml", "cron/c.yml~"]) {
    writeFileSync(join(home, file), "[");
  }
  await Bun.sleep(350);
  expect(batches).toEqual([]);
  writeFileSync(join(home, "cron/c.yml"), "{}");
  await Bun.sleep(40);
  watcher.stop();
  watcher.stop();
  await Bun.sleep(350);
  expect(batches).toEqual([]);
});

test("reports filesystem failures and rescans a directory on missing filenames", async () => {
  const { home, errors, batches } = fixture({
    watch(path, _options, listener) {
      const directory = basename(path);
      if (directory === "events") throw new Error("cannot watch events");
      const events = new EventEmitter();
      if (directory === "actions") {
        queueMicrotask(() => {
          events.emit("error", new Error("watch failed"));
          listener("rename", null);
        });
      }
      return {
        on: events.on.bind(events),
        close() {
          events.emit("close");
        },
      };
    },
  });
  writeFileSync(join(home, "actions", "recovered.yml"), "{}");
  await until(() => batches.length > 0);
  expect(batches).toEqual([["actions", "actions/recovered.yml"]]);
  expect(errors.map(String)).toEqual(["Error: cannot watch events", "Error: watch failed"]);
});
