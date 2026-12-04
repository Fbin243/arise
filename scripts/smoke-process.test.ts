import { expect, test } from "bun:test";
import { readSmokeVersion, stopSmokeProcess } from "./smoke-process.ts";

test("the version probe allows a delayed cold launch", () => {
  const deadlines: number[] = [];
  const version = readSmokeVersion("/arise", "1.2.3", (command, { timeout, killSignal }) => {
    expect(command).toEqual(["/arise", "version"]);
    expect(killSignal).toBe("SIGKILL");
    deadlines.push(timeout);
    if (timeout <= 12_000) {
      return { exitCode: 137, exitedDueToTimeout: true, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    }
    return { exitCode: 0, stdout: Buffer.from("arise 1.2.3 (api 1)\n"), stderr: Buffer.alloc(0) };
  });
  expect(version).toBe("arise 1.2.3 (api 1)");
  expect(deadlines).toEqual([10_000, 30_000]);
});

test("a version probe timeout is reported even if the process produced no output", () => {
  const deadlines: number[] = [];
  expect(() =>
    readSmokeVersion("/arise", "1.2.3", (_command, { timeout }) => {
      deadlines.push(timeout);
      return { exitCode: 137, exitedDueToTimeout: true, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    }),
  ).toThrow("arise version timed out after 30000ms");
  expect(deadlines).toEqual([10_000, 30_000]);
});

test("the probe still rejects the wrong bundled version", () => {
  const deadlines: number[] = [];
  expect(() =>
    readSmokeVersion("/arise", "1.2.3", (_command, { timeout }) => {
      deadlines.push(timeout);
      return { exitCode: 0, stdout: Buffer.from("arise 1.2.2 (api 1)\n"), stderr: Buffer.alloc(0) };
    }),
  ).toThrow(/expected arise 1\.2\.3.*\nstdout: arise 1\.2\.2 \(api 1\)/);
  expect(deadlines).toEqual([10_000]);
});

test("the version probe reports exit, signal, and captured output on failure", () => {
  const deadlines: number[] = [];
  expect(() =>
    readSmokeVersion("/arise", "1.2.3", (_command, { timeout }) => {
      deadlines.push(timeout);
      return { exitCode: 3, signalCode: "SIGTERM", stdout: Buffer.from("partial output\n"), stderr: Buffer.from("cannot load binary\n") };
    }),
  ).toThrow(/arise version failed .*exit: 3, signal: SIGTERM, timeout: 10000ms\)\nstdout: partial output\nstderr: cannot load binary/);
  expect(deadlines).toEqual([10_000]);
});

test("graceful smoke daemon exit needs no force kill", async () => {
  const signals: NodeJS.Signals[] = [];
  await stopSmokeProcess({ kill: (signal) => signals.push(signal), exited: Promise.resolve(0) }, 10);
  expect(signals).toEqual(["SIGTERM"]);
});

test("an uncooperative smoke daemon is force killed within a bound", async () => {
  const signals: NodeJS.Signals[] = [];
  let exit: (code: number) => void = () => {
    throw new Error("exit not initialized");
  };
  const exited = new Promise<number>((resolve) => {
    exit = resolve;
  });
  await stopSmokeProcess(
    {
      kill: (signal) => {
        signals.push(signal);
        if (signal === "SIGKILL") exit(137);
      },
      exited,
    },
    10,
  );
  expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
});

test("even force-kill failure has a bounded wait", async () => {
  const signals: NodeJS.Signals[] = [];
  const result = stopSmokeProcess({ kill: (signal) => signals.push(signal), exited: new Promise<number>(() => {}) }, 5);
  await expect(result).rejects.toThrow("did not exit");
  expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
});
