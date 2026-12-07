import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loggedCommand } from "./local-linux-process.ts";
import { LOG_LIMIT } from "./local-linux-log.ts";

const fixtureTimeoutMs = 30_000;

test("commands use owned log files and fail on unsuccessful exit", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-process-test-"));
  const log = join(cwd, "command.log");
  try {
    await loggedCommand({ args: ["/bin/sh", "-c", "printf logged"], cwd, log, timeoutMs: fixtureTimeoutMs });
    expect(readFileSync(log, "utf8")).toBe("logged");
    expect(statSync(log).mode & 0o777).toBe(0o600);
    await expect(loggedCommand({ args: ["/bin/sh", "-c", "exit 7"], cwd, log, timeoutMs: fixtureTimeoutMs })).rejects.toThrow("failed (7)");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 40_000);

test("short-lived commands finish and retain both output streams before reporting exit", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-fast-exit-test-"));
  try {
    for (let index = 0; index < 32; index++) {
      const log = join(cwd, `${index}.log`);
      await expect(
        loggedCommand({ args: ["/bin/sh", "-c", "printf out; printf err >&2; exit 7"], cwd, log, timeoutMs: fixtureTimeoutMs }),
      ).rejects.toThrow("failed (7)");
      expect(["outerr", "errout"]).toContain(readFileSync(log, "utf8"));
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 40_000);

test("commands are bounded by timeout and cancellation", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-timeout-test-"));
  const log = join(cwd, "command.log");
  try {
    await expect(loggedCommand({ args: [process.execPath, "-e", "setInterval(() => {}, 1000)"], cwd, log, timeoutMs: 50 })).rejects.toThrow(
      "timeout",
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      loggedCommand(
        {
          args: [process.execPath, "-e", `require("node:fs").writeFileSync(${JSON.stringify(join(cwd, "spawned"))}, "bad")`],
          cwd,
          log,
          timeoutMs: 1000,
        },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(readFileSync(log, "utf8")).toBe("");
    expect(existsSync(join(cwd, "spawned"))).toBe(false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("cancellation after spawn waits for process and streams to close", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-cancel-test-"));
  const log = join(cwd, "command.log");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50);
  try {
    await expect(
      loggedCommand(
        {
          args: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
          cwd,
          log,
          timeoutMs: 5000,
        },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(statSync(log).size).toBe(0);
  } finally {
    clearTimeout(timer);
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("commands fail on excessive logs or missing executables", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-limit-test-"));
  const log = join(cwd, "command.log");
  try {
    writeFileSync(log, Buffer.alloc(32 * 1024 * 1024 + 1));
    await expect(
      loggedCommand({ args: [process.execPath, "-e", "setInterval(() => {}, 1000)"], cwd, log, timeoutMs: 10_000 }),
    ).rejects.toThrow("log limit exceeded");
    expect(statSync(log).size).toBe(LOG_LIMIT);
    await expect(loggedCommand({ args: [join(cwd, "missing")], cwd, log, timeoutMs: 1000 })).rejects.toThrow();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a single forty MiB burst exiting immediately cannot grow the retained log past its byte cap", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-burst-test-"));
  const log = join(cwd, "command.log");
  try {
    await expect(
      loggedCommand({
        args: [process.execPath, "-e", "process.stdout.write(Buffer.alloc(40 * 1024 * 1024), () => process.exit(0))"],
        cwd,
        log,
        timeoutMs: fixtureTimeoutMs,
      }),
    ).rejects.toThrow("log limit exceeded");
    expect(statSync(log).size).toBe(LOG_LIMIT);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 40_000);

test("stdout and stderr share one cap including existing log bytes", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-combined-test-"));
  const log = join(cwd, "command.log");
  try {
    writeFileSync(log, "existing\n", { mode: 0o600 });
    await expect(
      loggedCommand({
        args: [
          process.execPath,
          "-e",
          "process.stdout.write(Buffer.alloc(24 * 1024 * 1024)); process.stderr.write(Buffer.alloc(24 * 1024 * 1024))",
        ],
        cwd,
        log,
        timeoutMs: fixtureTimeoutMs,
      }),
    ).rejects.toThrow("log limit exceeded");
    expect(statSync(log).size).toBe(LOG_LIMIT);
    expect(statSync(log).mode & 0o777).toBe(0o600);
    expect(readFileSync(log).subarray(0, 9).toString()).toBe("existing\n");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 40_000);

async function cancelWhenDescendantStarts(log: string, controller: AbortController): Promise<void> {
  const deadline = performance.now() + 25_000;
  while (!controller.signal.aborted) {
    if (existsSync(log) && readFileSync(log, "utf8") === "descendant started") {
      controller.abort();
      return;
    }
    if (performance.now() >= deadline) throw new Error("descendant did not signal readiness");
    await Bun.sleep(10);
  }
}

test("cancellation kills the owned process group so descendants cannot hold log streams open", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "local-linux-descendant-test-"));
  const log = join(cwd, "command.log");
  const finished = join(cwd, "finished");
  const script = `(printf 'descendant started'; sleep 35; printf survived > "$1") & wait`;
  const controller = new AbortController();
  const command = loggedCommand(
    { args: ["/bin/sh", "-c", script, "fixture", finished], cwd, log, timeoutMs: fixtureTimeoutMs },
    controller.signal,
  );
  const ready = cancelWhenDescendantStarts(log, controller);
  try {
    await Promise.all([expect(command).rejects.toThrow("cancelled"), ready]);
    expect(readFileSync(log, "utf8")).toBe("descendant started");
    expect(existsSync(finished)).toBe(false);
  } finally {
    controller.abort();
    await Promise.allSettled([command, ready]);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 40_000);
