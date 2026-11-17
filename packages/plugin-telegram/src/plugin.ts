import type { AriseHost, Plugin, PluginHandle } from "@arise/core";
import { formatLiveLine } from "./live.js";
import { createTelegramNotifier } from "./telegram.js";

const DEBOUNCE_MS = 2500;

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
      accounts: host.accounts,
    });
    const timers = new Map<string, NodeJS.Timeout>();
    const flush = (id: string): void => {
      timers.delete(id);
      const lines = host.activity(id, 200);
      const agent = lines[lines.length - 1]?.agent ?? "";
      void telegram.progress(id, host.timeline(id), lines.map(formatLiveLine), { working: host.working(id), agent }).catch(() => undefined);
    };
    const schedule = (id: string): void => {
      if (!timers.has(id))
        timers.set(
          id,
          setTimeout(() => flush(id), DEBOUNCE_MS),
        );
    };
    const offChange = host.onQuestChange((ids) => {
      for (const id of ids) {
        telegram.typing(id, host.working(id));
        schedule(id);
      }
    });
    const offActivity = host.onActivity((line) => {
      telegram.typing(line.questId, host.working(line.questId));
      schedule(line.questId);
    });
    for (const id of host.workingQuests()) telegram.typing(id, true);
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
