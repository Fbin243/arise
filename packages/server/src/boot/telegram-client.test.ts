import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TelegramClient } from "@arise/builtins";
import { apiUrlOf, startTelegramClient } from "./telegram-client.js";

test("the api url comes from ARISE_API_URL or the daemon port", () => {
  expect(apiUrlOf({})).toBe("http://127.0.0.1:7777");
  expect(apiUrlOf({ ARISE_PORT: "9000" })).toBe("http://127.0.0.1:9000");
  expect(apiUrlOf({ ARISE_API_URL: "http://daemon:1" })).toBe("http://daemon:1");
});

test("a standalone telegram client gets secrets, locale and the api url without the daemon", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-tg-"));
  writeFileSync(join(home, ".env"), "ARISE_TELEGRAM_TOKEN=from-file\nARISE_TELEGRAM_CHAT_ID=1\n");
  let seen: TelegramClient | undefined;
  let accountsFor = "";
  const handle = await startTelegramClient(
    { ARISE_HOME: home, ARISE_TELEGRAM_CHAT_ID: "42", ARISE_LOCALE: "vi" },
    {
      setup: (client) => {
        seen = client;
        return Promise.resolve({ stop: () => Promise.resolve() });
      },
      accounts: (url) => {
        accountsFor = url;
        return {
          models: () => Promise.resolve([]),
          providers: () => Promise.resolve([]),
          connectKey: () => Promise.resolve(),
          startOauth: () => Promise.reject(new Error("unused")),
          oauthStatus: () => Promise.reject(new Error("unused")),
          completeOauth: () => Promise.resolve(),
        };
      },
      log: { info() {}, warn() {} },
    },
  );
  await handle.stop();
  expect(seen?.secrets.get("ARISE_TELEGRAM_TOKEN")).toBe("from-file");
  expect(seen?.secrets.get("ARISE_TELEGRAM_CHAT_ID")).toBe("42");
  expect(seen?.locale).toBe("vi");
  expect(seen?.apiUrl).toBe("http://127.0.0.1:7777");
  expect(accountsFor).toBe("http://127.0.0.1:7777");
});
