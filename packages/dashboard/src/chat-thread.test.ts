import { expect, test } from "bun:test";
import { chatThread, currentTurn, sideOf } from "./chat-thread";

const message = (id: number, role: string, createdAt: number) => ({ id, role, createdAt });
const turn = (id: string, started: number) => ({ id, started });

test("places each agent turn between the prompt and its reply", () => {
  const items = chatThread([message(1, "user", 10), message(2, "agent", 30), message(3, "user", 40)], [turn("s:0", 12), turn("s:1", 41)]);
  expect(items.map((item) => item.key)).toEqual(["m1", "ts:0", "m2", "m3", "ts:1"]);
});

test("keeps a message ahead of a turn that starts at the same time", () => {
  expect(chatThread([message(1, "user", 5)], [turn("a", 5)]).map((item) => item.kind)).toEqual(["message", "turn"]);
});

test("drops turns older than the first loaded message", () => {
  expect(chatThread([message(7, "user", 100)], [turn("old", 50), turn("new", 120)]).map((item) => item.key)).toEqual(["m7", "tnew"]);
});

test("shows every turn when there are no messages yet", () => {
  expect(chatThread([], [turn("a", 1)]).map((item) => item.key)).toEqual(["ta"]);
});

test("maps message roles to bubble sides", () => {
  expect(["user", "agent", "error", "system"].map(sideOf)).toEqual(["user", "agent", "error", "system"]);
});

test("treats the last turn as current only when no user message follows it", () => {
  expect(currentTurn(chatThread([message(1, "user", 10), message(2, "agent", 30)], [turn("s:0", 12)]))).toBe("s:0");
  expect(currentTurn(chatThread([message(1, "user", 10), message(2, "agent", 30), message(3, "user", 40)], [turn("s:0", 12)]))).toBeUndefined();
  expect(currentTurn(chatThread([message(1, "user", 10), message(3, "user", 40)], [turn("s:0", 12), turn("s:1", 41)]))).toBe("s:1");
  expect(currentTurn(chatThread([message(1, "user", 10)], []))).toBeUndefined();
});
