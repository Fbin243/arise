import type { AriseHost, Plugin, PluginHandle } from "@arise/core";
import { createTelegramNotifier } from "./telegram.js";

const DEBOUNCE_MS = 2000;

function required(host: AriseHost, name: string): string {
  const value = host.env(name);
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

export const telegramPlugin: Plugin = {
  name: "telegram",
  requiredEnv: ["ARISE_TELEGRAM_TOKEN", "ARISE_TELEGRAM_CHAT_ID"],
  start(host: AriseHost): Promise<PluginHandle> {
    const telegram = createTelegramNotifier({
      token: required(host, "ARISE_TELEGRAM_TOKEN"),
      chatId: Number(required(host, "ARISE_TELEGRAM_CHAT_ID")),
      locale: host.locale,
      control: host,
    });
    const timers = new Map<string, NodeJS.Timeout>();
    const flush = (id: string): void => {
      timers.delete(id);
      void telegram.progress(id, host.timeline(id)).catch(() => undefined);
    };
    const unsubscribe = host.onQuestChange((ids) => {
      for (const id of ids) {
        if (!timers.has(id))
          timers.set(
            id,
            setTimeout(() => flush(id), DEBOUNCE_MS),
          );
      }
    });
    telegram.start();
    return Promise.resolve({
      notifier: telegram,
      async stop() {
        unsubscribe();
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
        await telegram.stop();
      },
    });
  },
};
