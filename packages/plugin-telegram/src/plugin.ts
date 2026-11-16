import type { AriseHost, Plugin, PluginHandle } from "@arise/core";
import { createTelegramNotifier } from "./telegram.js";

const DEBOUNCE_MS = 2500;
const LIVE_LINES = 8;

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
    const render = (id: string): string => {
      const live = host
        .activity(id, LIVE_LINES)
        .map((l) => `${l.agent} ${l.kind === "tool" ? ">" : "-"} ${l.text.replace(/\s+/g, " ").slice(0, 100)}`);
      return live.length === 0 ? host.timeline(id) : `${host.timeline(id)}\n\nlive:\n${live.join("\n")}`;
    };
    const flush = (id: string): void => {
      timers.delete(id);
      void telegram.progress(id, render(id)).catch(() => undefined);
    };
    const schedule = (id: string): void => {
      if (!timers.has(id))
        timers.set(
          id,
          setTimeout(() => flush(id), DEBOUNCE_MS),
        );
    };
    const offChange = host.onQuestChange((ids) => {
      ids.forEach(schedule);
    });
    const offActivity = host.onActivity((line) => {
      schedule(line.questId);
    });
    const unsubscribe = (): void => {
      offChange();
      offActivity();
    };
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
