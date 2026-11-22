import { API_VERSION, type Module } from "@arise/sdk";
import type { BuiltinService } from "../service.js";
import { setupTelegram } from "./setup.js";

export const telegram: Module = {
  id: "telegram",
  apiVersion: API_VERSION,
  description: "Telegram bot: notifications, live progress, quest control and model settings",
  requiredEnv: ["ARISE_TELEGRAM_TOKEN", "ARISE_TELEGRAM_CHAT_ID"],
};

export const telegramService: BuiltinService = {
  requires: [],
  start: (client) => setupTelegram(client),
};
