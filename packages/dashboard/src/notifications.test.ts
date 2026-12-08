import { afterAll, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { loadNotifications, saveNotifications } from "./notifications";

const browser = new Window();
const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", { configurable: true, value: browser });

beforeEach(() => browser.localStorage.clear());

afterAll(async () => {
  if (previous) Object.defineProperty(globalThis, "window", previous);
  else Reflect.deleteProperty(globalThis, "window");
  await browser.happyDOM.close();
});

test("round trips history including read state", () => {
  const items = [{ key: "q:needs_input:reason", questId: "q", title: "Title", text: "Reason", createdAt: 123, read: true }];
  expect(saveNotifications(items)).toBe(true);
  expect(loadNotifications()).toEqual(items);
});

test("rejects malformed stored entries and invalid JSON", () => {
  browser.localStorage.setItem("arise.quest-notifications", JSON.stringify([null, {}, { key: 3 }]));
  expect(loadNotifications()).toEqual([]);
  browser.localStorage.setItem("arise.quest-notifications", "{");
  expect(loadNotifications()).toEqual([]);
  browser.localStorage.setItem("arise.quest-notifications", "{}");
  expect(loadNotifications()).toEqual([]);
});

test("handles unavailable storage without crashing", () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: { get localStorage() { throw new Error("blocked"); } } });
  try {
    expect(loadNotifications()).toEqual([]);
    expect(saveNotifications([])).toBe(false);
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  }
});
