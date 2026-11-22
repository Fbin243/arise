#!/usr/bin/env bun
import pino from "pino";
import { createHttpAccounts, setupTelegram } from "@arise/builtins";
import { createApiClient } from "@arise/client";
import { readProcessEnv } from "./env.js";
import { startTelegramClient } from "./telegram-client.js";

const log = pino();
const handle = await startTelegramClient(readProcessEnv(), {
  setup: setupTelegram,
  accounts: (apiUrl) => createHttpAccounts(createApiClient(apiUrl)),
  log: { info: (message) => log.info(message), warn: (message) => log.warn(message) },
});
const stop = (): void => {
  void handle.stop().then(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
