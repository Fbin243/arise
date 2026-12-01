#!/usr/bin/env bun
import { procName } from "@arise/adapters";
import { daemonRestartArgv, runtimeKind } from "./assets.js";
import { startDaemon } from "./daemon.js";
import { stopWithin } from "./shutdown.js";
import { bootConfig, readProcessEnv } from "./env.js";
import { watchParent } from "./parent-watch.js";

process.title = procName("daemon");

let shutdown = (): void => process.exit(0);
const { parentPid, parentStartId } = bootConfig(readProcessEnv());
if (parentPid !== undefined) watchParent(parentPid, () => shutdown(), { startId: parentStartId });

const daemon = await startDaemon().catch((error: unknown) => {
  process.stderr.write(`arise: ${error instanceof Error ? error.message : String(error)}\n`);
  return process.exit(1);
});
const stopped = (): Promise<boolean> => stopWithin(() => daemon.stop());
shutdown = (): void => {
  void stopped().then(() => process.exit(0));
};
const restart = (): void => {
  void stopped().then(() => {
    Bun.spawn(daemonRestartArgv(runtimeKind(), process.execPath, process.argv), {
      argv0: procName("daemon"),
      cwd: process.cwd(),
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
    }).unref();
    process.exit(0);
  });
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGUSR2", restart);
