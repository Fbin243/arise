import { expect, test } from "bun:test";
import { cursorOf, emptyHistory, mergeMessages, withLatest, withOlder } from "./chat-history";

const message = (id: number, text = `m${id}`) => ({ id, text });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => message(from + index));

test("merging keeps id order, replaces changed messages and preserves identity when nothing changed", () => {
  const current = [message(1), message(3)];
  expect(mergeMessages(current, [])).toBe(current);
  expect(mergeMessages(current, [current[1] ?? message(0)])).toBe(current);
  const merged = mergeMessages(current, [message(2), message(3, "edited")]);
  expect(merged.map((m) => m.id)).toEqual([1, 2, 3]);
  expect(merged.at(-1)?.text).toBe("edited");
});

test("a full latest page leaves older history to load and a short one completes it", () => {
  const full = withLatest(emptyHistory(), range(61, 100), 40);
  expect(full.complete).toBe(false);
  expect(cursorOf(full)).toBe(61);
  const short = withLatest(emptyHistory(), range(1, 3), 40);
  expect(short.complete).toBe(true);
  expect(cursorOf(short)).toBeUndefined();
});

test("older pages prepend until a short page reaches the start", () => {
  const latest = withLatest(emptyHistory(), range(61, 100), 40);
  const older = withOlder(latest, range(21, 60), 40);
  expect(older.messages).toHaveLength(80);
  expect(older.older).toBe(1);
  expect(cursorOf(older)).toBe(21);
  const start = withOlder(older, range(1, 20), 40);
  expect(start.complete).toBe(true);
  expect(cursorOf(start)).toBeUndefined();
  expect(start.messages.map((m) => m.id)).toEqual(range(1, 100).map((m) => m.id));
});

test("live pages keep loaded history and messages that slid out of the latest window", () => {
  const loaded = withOlder(withLatest(emptyHistory(), range(61, 100), 40), range(21, 60), 40);
  const live = withLatest(loaded, range(63, 102), 40);
  expect(live.messages.map((m) => m.id)).toEqual(range(21, 102).map((m) => m.id));
  expect(live.complete).toBe(false);
  expect(live.older).toBe(1);
  const slid = withLatest(withLatest(emptyHistory(), range(61, 100), 40), range(62, 101), 40);
  expect(slid.messages[0]?.id).toBe(61);
});
