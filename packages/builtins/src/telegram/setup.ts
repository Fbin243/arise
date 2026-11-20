import { defineChannel, ignoreFailure, type AriseClient } from "@arise/sdk";
import type { ServiceHandle } from "../service.js";
import { formatLiveLine } from "./live.js";
import { createTelegramNotifier } from "./telegram.js";

const DEBOUNCE_MS = 2500;

function required(host: AriseClient, name: string): string {
  const value = host.env(name);
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

export function setupTelegram(host: AriseClient): Promise<ServiceHandle> {
  const telegram = createTelegramNotifier({
    token: required(host, "ARISE_TELEGRAM_TOKEN"),
    chatId: Number(required(host, "ARISE_TELEGRAM_CHAT_ID")),
    locale: host.locale,
    control: host,
    accounts: host.providers,
    warn: (message) => {
      host.log.warn(message);
    },
  });
  const timers = new Map<string, NodeJS.Timeout>();
  const flush = (id: string): void => {
    timers.delete(id);
    const lines = host.activity(id, 200);
    const agent = lines[lines.length - 1]?.agent ?? "";
    void ignoreFailure(
      telegram.progress(id, host.timeline(id), lines.map(formatLiveLine), { working: host.working(id), agent }),
      (message) => {
        host.log.warn(message);
      },
    );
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
    channels: [
      defineChannel({
        id: "telegram",
        send: (message) => telegram.notify(message),
      }),
    ],
    async stop() {
      unsubscribe();
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      await telegram.stop();
    },
  });
}
