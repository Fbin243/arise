#!/usr/bin/env node
import { startDaemon } from "./daemon.js";

const daemon = await startDaemon();
const shutdown = async () => {
  await daemon.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
