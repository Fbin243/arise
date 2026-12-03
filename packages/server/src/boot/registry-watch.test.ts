import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { DiskChange } from "./registry-inputs.js";
import { manualRegistryNotifications } from "./registry-watch-fixture.js";
import { RegistryWatch } from "./registry-watch.js";

const DIRECTORIES = ["watchers", "pipelines", "cron", "actions", "events"];
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function until(predicate: () => boolean, timeout = 3500): Promise<void> {
  const deadline = performance.now() + timeout;
  while (!predicate() && performance.now() < deadline) await Bun.sleep(10);
  expect(predicate()).toBe(true);
}

function fixture(
  options: Partial<ConstructorParameters<typeof RegistryWatch>[0]> = {},
  directories = DIRECTORIES,
  initialFiles: string[] = [],
) {
  const home = mkdtempSync(join(tmpdir(), "arise-registry-watch-"));
  for (const dir of directories) mkdirSync(join(home, dir));
  for (const file of initialFiles) writeFileSync(join(home, file), "{}");
  const batches: DiskChange[][] = [];
  const errors: unknown[] = [];
  const watcher = new RegistryWatch({
    home,
    reload: (files) => {
      batches.push(files);
    },
    report: (_path, error) => errors.push(error),
    ...options,
  });
  cleanups.push(
    () => rmSync(home, { recursive: true, force: true }),
    () => watcher.stop(),
  );
  return { home, batches, errors, watcher };
}

for (const operation of ["creation", "editing", "deletion"]) {
  test(`observes YAML ${operation} in all five directories across reload batches`, async () => {
    const files = DIRECTORIES.map((dir, i) => `${dir}/definition.${i % 2 === 0 ? "yaml" : "yml"}`).sort();
    const notifications = manualRegistryNotifications();
    const { home, batches, errors } = fixture({ watch: notifications.watch }, DIRECTORIES, operation === "creation" ? [] : files);
    const change = (file: string) => {
      const path = join(home, file);
      if (operation === "deletion") rmSync(path);
      else writeFileSync(path, "{enabled: false}");
      notifications.notify(dirname(path), basename(path));
    };
    const [first, ...rest] = files;
    if (!first) throw new Error("Missing registry file fixture");
    change(first);
    await until(() => batches.flat().some(({ path }) => path === first), 3000);
    for (const file of rest) change(file);
    const observed = () => new Set(batches.flat().map(({ path }) => path));
    await until(() => {
      const paths = observed();
      return files.every((file) => paths.has(file));
    }, 3000);
    expect([...observed()].sort()).toEqual(files);
    expect(batches.flat().every(({ repoId }) => repoId === null)).toBe(true);
    expect(errors).toEqual([]);
  }, 8000);
}

test("one burst of ten YAML notifications yields one reload despite stalled writes", async () => {
  const notifications = manualRegistryNotifications();
  const { home, batches } = fixture({ watch: notifications.watch });
  const directory = join(home, "watchers");
  const names = Array.from({ length: 10 }, (_, index) => `w${String(index)}.yaml`);
  for (const [index, name] of names.entries()) {
    if (index === 5) Bun.sleepSync(125);
    writeFileSync(join(directory, name), "{}");
  }
  for (const name of names) notifications.notify(directory, name);
  await until(() => batches.length > 0, 4000);
  await Bun.sleep(1100);
  expect(batches).toEqual([names.map((name) => ({ path: `watchers/${name}`, repoId: null }))]);
}, 8000);

test("sustained YAML notifications cannot postpone reload until they stop", async () => {
  const notifications = manualRegistryNotifications();
  const { home, batches } = fixture({ watch: notifications.watch });
  const directory = join(home, "events");
  writeFileSync(join(directory, "pulse.yml"), "{}");
  notifications.notify(directory, "pulse.yml");
  const timer = setInterval(() => notifications.notify(directory, "pulse.yml"), 80);
  try {
    await until(() => batches.length > 0, 4000);
    expect(batches[0]).toEqual([{ path: "events/pulse.yml", repoId: null }]);
  } finally {
    clearInterval(timer);
  }
}, 8000);

test("attaches to newly created and replaced directories, and observes atomic file saves", async () => {
  const notifications = manualRegistryNotifications();
  const { home, batches, errors } = fixture({ watch: notifications.watch }, []);
  const dir = join(home, "actions");
  mkdirSync(dir);
  writeFileSync(join(dir, "demo.action.yml"), "{}");
  notifications.notify(home, "actions");
  await until(() => batches.length > 0);
  expect(batches[0]).toEqual([{ path: "actions/demo.action.yml", repoId: null }]);
  renameSync(dir, join(home, "old-actions"));
  mkdirSync(dir);
  notifications.notify(home, "actions");
  await until(() => batches.length > 1);
  expect(batches[1]).toEqual([{ path: "actions/demo.action.yml", repoId: null }]);
  writeFileSync(join(dir, ".editor.yaml"), "{}");
  notifications.notify(dir, ".editor.yaml");
  renameSync(join(dir, ".editor.yaml"), join(dir, "demo.action.yml"));
  notifications.notify(dir, "demo.action.yml");
  await until(() => batches.length > 2);
  expect(batches[2]).toEqual([{ path: "actions/demo.action.yml", repoId: null }]);
  expect(errors).toEqual([]);
}, 12_000);

test("recovers missing directory notifications within registered roots", async () => {
  const { home, batches, watcher } = fixture({ watch: () => ({ on() {}, close() {} }) }, []);
  const project = join(home, "repo");
  mkdirSync(project);
  const root = join(project, ".arise");
  watcher.addScope(root, "repo");
  writeFileSync(join(project, "ignored.yaml"), "{}");
  mkdirSync(join(home, "actions"));
  writeFileSync(join(home, "actions/demo.action.yml"), "{}");
  mkdirSync(root);
  writeFileSync(join(root, "config.yaml"), "{}");
  await until(() => batches.flat().length >= 2);
  expect(batches.flat()).toEqual([
    { path: "actions/demo.action.yml", repoId: null },
    { path: "config.yaml", repoId: "repo" },
  ]);
  writeFileSync(join(root, "config.tmp"), "{model: new/model}");
  renameSync(join(root, "config.tmp"), join(root, "config.yaml"));
  await until(() => batches.flat().length >= 3);
  expect(batches.slice(-1)).toEqual([[{ path: "config.yaml", repoId: "repo" }]]);
}, 8000);

test("attaches to a missing home and recovers when its tree is replaced", async () => {
  const { home: root, batches } = fixture({}, []);
  const home = join(root, "missing", "home");
  const watcher = new RegistryWatch({
    home,
    reload: (files) => {
      batches.push(files);
    },
    report: (path, error) => {
      throw new Error(`Cannot watch ${path}`, { cause: error });
    },
  });
  cleanups.push(() => watcher.stop());
  const skill = "skills/tool/SKILL.md";
  mkdirSync(join(home, "skills/tool"), { recursive: true });
  writeFileSync(join(home, skill), "initial");
  writeFileSync(join(home, "skills/tool/README.md"), "ignored");
  await until(() => batches.length === 1);
  renameSync(home, join(root, "old-home"));
  mkdirSync(home);
  writeFileSync(join(home, "config.yaml"), "{}");
  await until(() => batches.length === 2);
  expect(batches).toEqual([
    [{ path: skill, repoId: null }],
    [
      { path: "config.yaml", repoId: null },
      { path: skill, repoId: null },
    ],
  ]);
});
test("ignores unrelated paths and editor temps and cancels an already queued reload", async () => {
  const { home, batches, watcher } = fixture();
  mkdirSync(join(home, "agents"));
  mkdirSync(join(home, "project"));
  for (const file of ["agents/README.md", "project/a.yml", "watchers/readme", "actions/.temp.yaml", "cron/c.yml~"]) {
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
  expect(batches).toEqual([[{ path: "actions/recovered.yml", repoId: null }]]);
  expect(errors.map(String)).toContain("Error: cannot watch events");
  expect(errors.map(String)).toContain("Error: watch failed");
});
