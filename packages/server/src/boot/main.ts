#!/usr/bin/env bun
import { spawnManaged } from "@arise/sdk/managed-process";
import { probeProcess } from "@arise/sdk/process";
import { daemonRestartArgv, runtimeKind } from "./assets.js";
import { stopWithin } from "./shutdown.js";
import { bootConfig, readProcessEnv } from "./env.js";
import { watchParent } from "./parent-watch.js";

let shutdown = (): void => process.exit(0);
const { parentPid, parentStartId } = bootConfig(readProcessEnv());
if (parentPid !== undefined) watchParent(parentPid, () => shutdown(), { startId: parentStartId });

const { procName } = await import("@arise/adapters");
process.title = procName("daemon");
const daemon = await import("./daemon.js")
  .then((module) => module.startDaemon())
  .catch((error: unknown) => {
    process.stderr.write(`arise: ${error instanceof Error ? error.message : String(error)}\n`);
    return process.exit(1);
  });
const stopped = (): Promise<boolean> => stopWithin(() => daemon.stop());
shutdown = (): void => {
  void stopped().then(() => process.exit(0));
};
const restart = (): void => {
  void stopped()
    .then(async () => {
      const parent = parentPid === undefined ? undefined : probeProcess(parentPid);
      if (parent !== undefined && (parent.status !== "alive" || (parentStartId !== undefined && parent.identity.startId !== parentStartId)))
        throw new Error("restart parent identity is unavailable or changed");
      const child = await spawnManaged(daemonRestartArgv(runtimeKind(), process.execPath, process.argv), {
        argv0: procName("daemon"),
        cwd: process.cwd(),
        output: "ignore",
        handoff: true,
        ...(parent?.status === "alive" ? { parent: parent.identity } : {}),
      });
      await child.stdin.end();
      child.detach();
      process.exit(0);
    })
    .catch((error: unknown) => {
      process.stderr.write(`arise: restart handoff failed: ${String(error)}\n`);
      process.exit(1);
    });
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGUSR2", restart);
