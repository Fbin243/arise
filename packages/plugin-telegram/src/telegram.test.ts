import { describe, expect, it } from "vitest";
import { parseTelegramCommand } from "./telegram.js";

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
});
