import { expect, test } from "bun:test";
import { initializeService } from "./service.js";

test("logs backup paths before completing service startup", () => {
  const messages: unknown[] = [];
  const log = { info: (...args: unknown[]) => messages.push(args), error: (...args: unknown[]) => messages.push(args) };
  expect(
    initializeService((backup) => {
      backup("/state/arise.db.bak-1");
      return "ready";
    }, log),
  ).toBe("ready");
  expect(messages).toEqual([[{ path: "/state/arise.db.bak-1" }, "database backup created before migration"]]);
});

test("logs clear startup errors and preserves the refusal", () => {
  const messages: unknown[] = [];
  const log = { info: (...args: unknown[]) => messages.push(args), error: (...args: unknown[]) => messages.push(args) };
  const message = "database is newer than this arise (schema 99 > 22); upgrade arise or restore a backup";
  expect(() =>
    initializeService(() => {
      throw new Error(message);
    }, log),
  ).toThrow(message);
  expect(messages).toEqual([[{ err: message }, "service startup refused"]]);
});
