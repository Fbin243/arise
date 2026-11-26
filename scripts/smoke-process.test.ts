import { expect, test } from "bun:test";
import { stopSmokeProcess } from "./smoke-process.ts";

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
