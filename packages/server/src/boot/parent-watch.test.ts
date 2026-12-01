import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { PARENT_POLL_MS, processAlive, watchParent } from "./parent-watch.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test("the watcher polls the parent and fires once when it disappears", async () => {
  let up = true;
  const polled: number[] = [];
  let gone = 0;
  watchParent(
    4242,
    () => {
      gone += 1;
    },
    {
      intervalMs: 5,
      alive: (pid) => {
        polled.push(pid);
        return up;
      },
    },
  );
  await sleep(30);
  expect(gone).toBe(0);
  expect(polled.length).toBeGreaterThan(0);
  expect(new Set(polled)).toEqual(new Set([4242]));
  up = false;
  await sleep(40);
  expect(gone).toBe(1);
  const seen = polled.length;
  await sleep(30);
  expect(polled.length).toBe(seen);
});

test("a stopped watcher never fires", async () => {
  let gone = 0;
  const watch = watchParent(
    1234,
    () => {
      gone += 1;
    },
    { intervalMs: 5, alive: () => false },
  );
  watch.stop();
  watch.stop();
  await sleep(30);
  expect(gone).toBe(0);
});

test.each([undefined, ""])("a reused parent pid exits after an unreadable identity of %s", async (unreadable) => {
  let identity: string | undefined = "original";
  let gone = 0;
  const watch = watchParent(
    4242,
    () => {
      gone += 1;
    },
    { intervalMs: 5, alive: () => true, startId: () => identity },
  );
  try {
    await sleep(20);
    expect(gone).toBe(0);
    identity = unreadable;
    await sleep(20);
    expect(gone).toBe(0);
    identity = "replacement";
    await sleep(30);
    expect(gone).toBe(1);
  } finally {
    watch.stop();
  }
});

test.each([undefined, ""])("an initially unreadable identity of %s is captured once available", async (unreadable) => {
  let identity: string | undefined = unreadable;
  let gone = 0;
  const watch = watchParent(
    4242,
    () => {
      gone += 1;
    },
    { intervalMs: 5, alive: () => true, startId: () => identity },
  );
  try {
    await sleep(20);
    expect(gone).toBe(0);
    identity = "original";
    await sleep(20);
    expect(gone).toBe(0);
    identity = "replacement";
    await sleep(30);
    expect(gone).toBe(1);
  } finally {
    watch.stop();
  }
});

test("the default poll interval is two seconds", () => {
  expect(PARENT_POLL_MS).toBe(2000);
});

test("processAlive sees this process and rejects a pid that no longer exists", async () => {
  expect(processAlive(process.pid)).toBe(true);
  const child = spawn(process.execPath, ["-e", "0"]);
  const pid = child.pid ?? 0;
  await new Promise<void>((resolve) => child.once("exit", () => resolve()));
  expect(pid).toBeGreaterThan(1);
  expect(processAlive(pid)).toBe(false);
});

test("a real watcher process exits within five seconds once its parent process is killed", async () => {
  const parent = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" });
  const parentPid = parent.pid ?? 0;
  const modulePath = new URL("./parent-watch.ts", import.meta.url).pathname;
  const watcher = spawn(
    process.execPath,
    [
      "-e",
      `const { watchParent } = await import(${JSON.stringify(modulePath)}); watchParent(${String(parentPid)}, () => process.exit(7), { intervalMs: 100 }); setInterval(() => undefined, 1000); process.stdout.write("ready\\n");`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  try {
    await new Promise<void>((resolve) => watcher.stdout.once("data", () => resolve()));
    await sleep(300);
    expect(watcher.exitCode).toBeNull();
    const started = Date.now();
    const exited = new Promise<number | null>((resolve) => watcher.once("exit", (code) => resolve(code)));
    parent.kill("SIGKILL");
    expect(await exited).toBe(7);
    expect(Date.now() - started).toBeLessThan(5000);
  } finally {
    parent.kill("SIGKILL");
    watcher.kill("SIGKILL");
  }
});
