#!/usr/bin/env bun
import { startDaemon } from "./daemon.js";

const daemon = await startDaemon();
const STOP_GRACE_MS = 5000;
const stopped = (): Promise<void> => Promise.race([daemon.stop(), new Promise<void>((r) => setTimeout(r, STOP_GRACE_MS))]);
const shutdown = (): void => {
  void stopped().then(() => process.exit(0));
};
const restart = (): void => {
  void stopped().then(() => {
    Bun.spawn([process.argv0, ...process.argv.slice(1)], {
      cwd: process.cwd(),
      env: process.env,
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
