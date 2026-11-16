import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTelegramCommand } from "./telegram.js";
import { createTypingLoop } from "./typing.js";

describe("parseTelegramCommand", () => {
  it("parses quest flags", () => {
    expect(parseTelegramCommand("/quest --grill --repo foo add a thing")).toEqual({
      kind: "quest",
      prompt: "add a thing",
      repo: "foo",
      planMode: "grill",
    });
  });
  it("ignores plain text and strips bot suffix", () => {
    expect(parseTelegramCommand("hello")).toBeUndefined();
    expect(parseTelegramCommand("/status@arise_tele_bot")).toEqual({ kind: "status" });
  });
  it("parses id commands and stop all", () => {
    expect(parseTelegramCommand("/approve abc123")).toEqual({ kind: "act", action: "approve", id: "abc123" });
    expect(parseTelegramCommand("/stop")).toEqual({ kind: "stopAll" });
    expect(parseTelegramCommand("/answer abc 1B; 2A")).toEqual({ kind: "say", verb: "answer", id: "abc", text: "1B; 2A" });
    expect(parseTelegramCommand("/answer abc")).toEqual({ kind: "invalid", usage: "/answer <id> <text>" });
  });
});

describe("typing loop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts once and keeps going while any quest is on", async () => {
    const send = vi.fn(() => Promise.resolve());
    const loop = createTypingLoop(send, 4000);
    loop.set("a", true);
    loop.set("b", true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(send).toHaveBeenCalledTimes(2);
    loop.set("a", false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(send).toHaveBeenCalledTimes(3);
    loop.stop();
  });

  it("clears when all quests are off", async () => {
    const send = vi.fn(() => Promise.resolve());
    const loop = createTypingLoop(send, 4000);
    loop.set("a", true);
    loop.set("a", false);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(12000);
    expect(send).toHaveBeenCalledTimes(1);
    loop.set("a", true);
    expect(send).toHaveBeenCalledTimes(2);
    loop.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("swallows send errors", async () => {
    const send = vi.fn(() => Promise.reject(new Error("net")));
    const loop = createTypingLoop(send, 1000);
    loop.set("a", true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(4);
    loop.stop();
  });
});
