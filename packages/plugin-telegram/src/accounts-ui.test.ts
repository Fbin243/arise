import { describe, expect, it } from "bun:test";
import type { AccountsHost } from "@arise/core";
import { createAccountsUi } from "./accounts-ui.js";
import { parseTelegramCommand } from "./commands.js";

function fakeAccounts(calls: string[]): AccountsHost {
  return {
    models: () =>
      Promise.resolve([
        { ref: "anthropic/claude-opus-5-5", provider: "anthropic", name: "Opus" },
        { ref: "openai/gpt-x", provider: "openai", name: "GPT" },
      ]),
    providers: () =>
      Promise.resolve([
        { id: "anthropic", name: "Anthropic", connected: true, methods: [{ id: "o1", kind: "oauth", label: "Browser" }] },
        { id: "openai", name: "OpenAI", connected: false, methods: [{ id: "key", kind: "key", label: "API key" }] },
      ]),
    connectKey: (p, k) => {
      calls.push(`key:${p}:${k}`);
      return Promise.resolve();
    },
    startOauth: () => Promise.resolve({ attemptId: "a1", url: "https://login.test", instructions: "", needsCode: true }),
    oauthStatus: () => Promise.resolve({ status: "pending" }),
    completeOauth: (p, a, c) => {
      calls.push(`code:${p}:${a}:${c ?? ""}`);
      return Promise.resolve();
    },
    modelSettings: () => [{ agent: "bellion", role: "planner", model: "anthropic/claude-opus-5-5", overridden: false }],
    setModel: (agent, model) => {
      calls.push(`set:${agent}:${model}`);
      return Promise.resolve(`${agent} -> ${model}`);
    },
    resetModels: () => "cleared",
  };
}

function setup() {
  const calls: string[] = [];
  const sent: string[] = [];
  const removed: number[] = [];
  const ui = createAccountsUi({
    accounts: fakeAccounts(calls),
    locale: "en",
    send: (text) => {
      sent.push(text);
      return Promise.resolve();
    },
    remove: (id) => {
      removed.push(id);
      return Promise.resolve();
    },
  });
  return { ui, calls, sent, removed };
}

describe("account commands", () => {
  it("parses model and login commands", () => {
    expect(parseTelegramCommand("/models")).toEqual({ kind: "models" });
    expect(parseTelegramCommand("/model")).toEqual({ kind: "model" });
    expect(parseTelegramCommand("/model reset")).toEqual({ kind: "modelReset" });
    expect(parseTelegramCommand("/model all openai/gpt-x")).toEqual({ kind: "model", agent: "all", model: "openai/gpt-x" });
    expect(parseTelegramCommand("/model bellion")).toMatchObject({ kind: "invalid" });
    expect(parseTelegramCommand("/login openai sk-1")).toEqual({ kind: "login", provider: "openai", key: "sk-1" });
  });
});

describe("accounts ui", () => {
  it("changes a model through the button flow", async () => {
    const { ui, calls } = setup();
    expect(await ui.callback(["ma", "bellion"], true)).toBe("bellion");
    await ui.callback(["mv", "bellion", "1"], true);
    expect(await ui.callback(["mm", "bellion", "1", "0"], true)).toBe("openai/gpt-x");
    expect(calls).toEqual(["set:bellion:openai/gpt-x"]);
  });

  it("stores an API key sent as a message and deletes it", async () => {
    const { ui, calls, removed } = setup();
    await ui.callback(["lp", "1"], true);
    expect(await ui.text("sk-secret", { isPrivate: true, messageId: 9 })).toBe(true);
    expect(calls).toEqual(["key:openai:sk-secret"]);
    expect(removed).toEqual([9]);
    expect(await ui.text("later", { isPrivate: true, messageId: 10 })).toBe(false);
  });

  it("refuses login outside private chats", async () => {
    const { ui, calls, sent } = setup();
    await ui.command({ kind: "login", provider: "openai", key: "sk-x" }, { isPrivate: false, messageId: 1 });
    expect(calls).toEqual([]);
    expect(sent[0]).toContain("private");
    expect(await ui.callback(["lp", "1"], false)).toContain("private");
  });

  it("completes oauth with a pasted code", async () => {
    const { ui, calls, sent } = setup();
    await ui.callback(["lp", "0"], true);
    expect(sent.at(-1)).toContain("https://login.test");
    await ui.text("CODE1", { isPrivate: true, messageId: 2 });
    expect(calls).toEqual(["code:anthropic:a1:CODE1"]);
  });
});
