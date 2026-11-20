import { describe, expect, it, mock } from "bun:test";
import { parseTelegramCommand } from "./commands.js";
import { createTypingLoop, type Every } from "./typing.js";
import { COMMAND_MENU } from "./commands.js";
import { createWorktreeUi } from "./worktrees.js";
import type { InlineKeyboard } from "grammy";

describe("parseTelegramCommand", () => {
  it("parses quest flags", () => {
    expect(parseTelegramCommand("/quest --grill --repo foo add a thing")).toEqual({
      kind: "quest",
      prompt: "add a thing",
      repo: "foo",
      planMode: "grill",
    });
  });
  it.each([
    ["ascii", "--"],
    ["em dash", "\u2014"],
    ["en dash", "\u2013"],
  ])("accepts %s flags and removes them from the prompt", (_name, dash) => {
    expect(parseTelegramCommand(`/quest ${dash}grill ${dash}repo foo add a thing`)).toEqual({
      kind: "quest",
      prompt: "add a thing",
      repo: "foo",
      planMode: "grill",
    });
    expect(parseTelegramCommand(`/quest ${dash}direct add a thing`)).toEqual({
      kind: "quest",
      prompt: "add a thing",
      planMode: "direct",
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

  it("parses worktree commands", () => {
    expect(parseTelegramCommand("/worktree abc12345")).toEqual({ kind: "worktrees", id: "abc12345" });
    expect(parseTelegramCommand("/worktree abc12345 arise_foo")).toEqual({ kind: "worktree", id: "abc12345", target: "arise_foo" });
    expect(parseTelegramCommand("/worktree abc arise/foo bar")).toEqual({ kind: "worktree", id: "abc", target: "arise/foo bar" });
    expect(parseTelegramCommand("/worktree")).toEqual({ kind: "invalid", usage: "/worktree <id> [target]" });
    expect(COMMAND_MENU.some((c) => c.command === "worktree")).toBe(true);
  });
});

const LIST = ["1. * arise_one (arise/one)", "2. - arise_two (arise/two)", "3. - arise_three (arise/three) (used by 99999999)"].join("\n");

function buttons(markup: InlineKeyboard | undefined): { text: string; data: string }[] {
  return (markup?.inline_keyboard ?? []).flat().flatMap((b) => ("callback_data" in b ? [{ text: b.text, data: b.callback_data }] : []));
}

function worktreeSetup(reply: { text: string; needsConfirm: boolean }[] = []) {
  const sent: { text: string; markup: InlineKeyboard | undefined }[] = [];
  const switched: string[] = [];
  const queue = [...reply];
  const ui = createWorktreeUi({
    confirmLabel: "Confirm",
    send: (text, markup) => {
      sent.push({ text, markup });
      return Promise.resolve();
    },
    control: {
      workdirs: () => Promise.resolve(LIST),
      switchWorkdir: (id, target, confirm) => {
        switched.push(`${id}:${target}:${String(confirm)}`);
        return Promise.resolve(queue.shift() ?? { text: "switched", needsConfirm: false });
      },
    },
  });
  return { ui, sent, switched };
}

describe("worktree buttons", () => {
  it("lists a button for every worktree that is not current", async () => {
    const { ui, sent } = worktreeSetup();
    await ui.list("abc12345");
    expect(sent[0]?.text).toBe(LIST);
    expect(buttons(sent[0]?.markup)).toEqual([
      { text: "arise_two", data: "wt:abc12345:1" },
      { text: "arise_three", data: "wt:abc12345:2" },
    ]);
    expect(buttons(sent[0]?.markup).every((b) => Buffer.byteLength(b.data) <= 64)).toBe(true);
  });

  it("switches when a worktree button is tapped", async () => {
    const { ui, sent, switched } = worktreeSetup();
    expect(await ui.callback(["wt", "abc12345", "1"])).toBe("");
    expect(switched).toEqual(["abc12345:arise_two:false"]);
    expect(sent[0]?.text).toBe("[abc12345] switched");
    expect(sent[0]?.markup).toBeUndefined();
  });

  it("expires buttons for the current or a vanished worktree", async () => {
    const { ui, switched } = worktreeSetup();
    expect(await ui.callback(["wt", "abc12345", "0"])).toBe("expired");
    expect(await ui.callback(["wt", "abc12345", "9"])).toBe("expired");
    expect(switched).toEqual([]);
  });

  it("offers a confirm button that switches with confirm=true once", async () => {
    const { ui, sent, switched } = worktreeSetup([{ text: "confirmation needed:\n- dirty", needsConfirm: true }]);
    await ui.callback(["wt", "abc12345", "2"]);
    expect(sent[0]?.text).toContain("dirty");
    const [confirm] = buttons(sent[0]?.markup);
    expect(confirm?.text).toBe("Confirm");
    expect(confirm?.data).toMatch(/^wtc:abc12345:\d+$/);
    const parts = (confirm?.data ?? "").split(":");
    expect(await ui.callback(parts)).toBe("");
    expect(switched).toEqual(["abc12345:arise_three:false", "abc12345:arise_three:true"]);
    expect(await ui.callback(parts)).toBe("expired");
  });

  it("starts the confirm flow for a typed target", async () => {
    const { ui, sent } = worktreeSetup([{ text: "confirmation needed:\n- running", needsConfirm: true }]);
    await ui.switchTo("abc12345", "arise/two");
    expect(buttons(sent[0]?.markup)[0]?.data).toMatch(/^wtc:abc12345:/);
  });

  it("ignores unrelated callbacks", async () => {
    const { ui } = worktreeSetup();
    expect(await ui.callback(["act", "approve", "q"])).toBeUndefined();
    expect(await ui.callback(["wt"])).toBeUndefined();
    expect(await ui.callback(["qa", "abc", "1"])).toBeUndefined();
  });
});

interface FakeClock {
  every: Every;
  count(): number;
  advance(ms: number): Promise<void>;
}

function fakeClock(): FakeClock {
  const timers = new Map<number, { fn: () => void; ms: number; elapsed: number }>();
  let next = 0;
  return {
    every(fn, ms) {
      const id = next++;
      timers.set(id, { fn, ms, elapsed: 0 });
      return () => {
        timers.delete(id);
      };
    },
    count: () => timers.size,
    async advance(ms) {
      for (let t = 0; t < ms; t++) {
        for (const timer of [...timers.values()]) {
          timer.elapsed++;
          if (timer.elapsed >= timer.ms) {
            timer.elapsed = 0;
            timer.fn();
          }
        }
      }
      await Promise.resolve();
    },
  };
}

describe("typing loop", () => {
  it("starts once and keeps going while any quest is on", async () => {
    const clock = fakeClock();
    const send = mock(() => Promise.resolve());
    const loop = createTypingLoop(send, () => undefined, 4000, clock.every);
    loop.set("a", true);
    loop.set("b", true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(clock.count()).toBe(1);
    await clock.advance(4000);
    expect(send).toHaveBeenCalledTimes(2);
    loop.set("a", false);
    await clock.advance(4000);
    expect(send).toHaveBeenCalledTimes(3);
    loop.stop();
  });

  it("clears when all quests are off", async () => {
    const clock = fakeClock();
    const send = mock(() => Promise.resolve());
    const loop = createTypingLoop(send, () => undefined, 4000, clock.every);
    loop.set("a", true);
    loop.set("a", false);
    expect(clock.count()).toBe(0);
    await clock.advance(12000);
    expect(send).toHaveBeenCalledTimes(1);
    loop.set("a", true);
    expect(send).toHaveBeenCalledTimes(2);
    loop.stop();
    expect(clock.count()).toBe(0);
  });

  it("keeps ticking after send errors and reports them", async () => {
    const clock = fakeClock();
    const send = mock(() => Promise.reject(new Error("net")));
    const seen: string[] = [];
    const loop = createTypingLoop(
      send,
      (text) => {
        seen.push(text);
      },
      1000,
      clock.every,
    );
    loop.set("a", true);
    await clock.advance(3000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(seen.length).toBeGreaterThan(0);
    loop.stop();
  });

  it("reports send errors through the named helper", async () => {
    const clock = fakeClock();
    const seen: string[] = [];
    const send = mock(() => Promise.reject(new Error("net")));
    const loop = createTypingLoop(
      send,
      (text) => {
        seen.push(text);
      },
      1000,
      clock.every,
    );
    loop.set("a", true);
    await Promise.resolve();
    expect(seen).toEqual(["net"]);
    loop.stop();
  });
});
