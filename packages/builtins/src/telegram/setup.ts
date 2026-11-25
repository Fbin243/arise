import { type ApiClient, type Fetcher, authenticatedFetch, createApiClient, subscribeEvents, unwrap } from "@arise/client";
import { type AriseClient, defineChannel, ignoreFailure } from "@arise/sdk";
import type { ServiceHandle } from "../service.js";
import { createChatBackend, createHttpAccounts, timelineText } from "./backend.js";
import { formatLiveLine } from "./live.js";
import { createTelegramNotifier } from "./telegram.js";

const DEBOUNCE_MS = 2500;
const LIVE_LINES = 200;

export type TelegramClient = AriseClient<never>;

export interface TelegramOptions {
  fetcher?: Fetcher;
}

function required(client: TelegramClient, name: string): string {
  const value = client.secrets.get(name);
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

async function snapshot(api: ApiClient, id: string) {
  const param = { id };
  const view = await unwrap(api.api.quests[":id"].$get({ param }));
  const lines = await unwrap(api.api.quests[":id"].activity.$get({ param, query: { limit: String(LIVE_LINES) } }));
  return { view, lines };
}

export function setupTelegram(client: TelegramClient, options: TelegramOptions = {}): Promise<ServiceHandle> {
  const fetcher: Fetcher =
    options.fetcher ??
    ((input, init) => {
      const headers = new Headers(init?.headers);
      const token = client.secrets.get("ARISE_API_TOKEN");
      if (token !== undefined && token !== "") headers.set("authorization", `Bearer ${token}`);
      return authenticatedFetch(input, { ...init, headers });
    });
  const api = createApiClient(client.apiUrl, fetcher);
  const warn = (message: string): void => client.log.warn(message);
  const telegram = createTelegramNotifier({
    token: required(client, "ARISE_TELEGRAM_TOKEN"),
    chatId: Number(required(client, "ARISE_TELEGRAM_CHAT_ID")),
    locale: client.locale,
    control: createChatBackend(api),
    accounts: createHttpAccounts(api),
    warn,
  });
  const timers = new Map<string, NodeJS.Timeout>();
  const flush = async (id: string): Promise<void> => {
    timers.delete(id);
    const { view, lines } = await snapshot(api, id);
    const working = view.activity === "active";
    telegram.typing(id, working);
    const agent = lines[lines.length - 1]?.agent ?? "";
    await telegram.progress(id, timelineText(view), lines.map(formatLiveLine), { working, agent });
  };
  const schedule = (id: string): void => {
    if (timers.has(id)) return;
    timers.set(
      id,
      setTimeout(() => {
        void ignoreFailure(flush(id), warn);
      }, DEBOUNCE_MS),
    );
  };
  const unsubscribe = subscribeEvents(
    client.apiUrl,
    {
      change: (changes) => {
        for (const id of new Set(changes.flatMap((c) => (c.questId === null ? [] : [c.questId])))) schedule(id);
      },
      activity: (line) => {
        telegram.typing(line.questId, true);
        schedule(line.questId);
      },
      error: warn,
    },
    { fetcher },
  );
  void ignoreFailure(
    unwrap(api.api.quests.$get()).then((quests) => {
      for (const q of quests) if (q.activity === "active") telegram.typing(q.id, true);
    }),
    warn,
  );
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
