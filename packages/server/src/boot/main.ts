#!/usr/bin/env bun
import { procName } from "@arise/adapters";
import { daemonRestartArgv, runtimeKind } from "./assets.js";
import { startDaemon } from "./daemon.js";
import { bootConfig, readProcessEnv } from "./env.js";
import { watchParent } from "./parent-watch.js";

process.title = procName("daemon");

const daemon = await startDaemon().catch((error: unknown) => {
  process.stderr.write(`arise: ${error instanceof Error ? error.message : String(error)}\n`);
  return process.exit(1);
});
const STOP_GRACE_MS = 5000;
const stopped = (): Promise<void> => Promise.race([daemon.stop(), new Promise<void>((r) => setTimeout(r, STOP_GRACE_MS))]);
const shutdown = (): void => {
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

const parentPid = bootConfig(readProcessEnv()).parentPid;
if (parentPid !== undefined) watchParent(parentPid, shutdown);
