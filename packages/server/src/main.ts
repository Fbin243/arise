#!/usr/bin/env node
import { startDaemon } from "./daemon.js";

const daemon = await startDaemon();
const shutdown = (): void => {
  void daemon.stop().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
