import { API_VERSION, defineExtension } from "@arise/sdk";
import { setupTelegram } from "./src/setup.js";

export const extension = defineExtension({
  id: "telegram",
  apiVersion: API_VERSION,
  description: "Telegram bot: notifications, live progress, quest control and model settings",
  requiredEnv: ["ARISE_TELEGRAM_TOKEN", "ARISE_TELEGRAM_CHAT_ID"],
  setup: (host) => setupTelegram(host),
});
