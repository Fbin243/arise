import { describe, expect, it } from "bun:test";
import type { ProviderAuthPort } from "@arise/sdk";
import { createAccountsUi } from "./accounts-ui.js";
import { parseTelegramCommand } from "./commands.js";

function fakeAccounts(calls: string[]): ProviderAuthPort {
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
  };
}

function setup() {
  const calls: string[] = [];
  const sent: string[] = [];
  const removed: number[] = [];
  const warnings: string[] = [];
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
    warn: (message) => {
      warnings.push(message);
    },
  });
  return { ui, calls, sent, removed, warnings };
}

describe("account commands", () => {
  it("parses model and login commands", () => {
    expect(parseTelegramCommand("/models")).toEqual({ kind: "models" });
    expect(parseTelegramCommand("/login openai sk-1")).toEqual({ kind: "login", provider: "openai", key: "sk-1" });
  });
});

describe("accounts ui", () => {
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

  it("reports a failure to delete the key message", async () => {
    const warnings: string[] = [];
    const ui = createAccountsUi({
      accounts: fakeAccounts([]),
      locale: "en",
      send: () => Promise.resolve(),
      remove: () => Promise.reject(new Error("cant delete")),
      warn: (message) => {
        warnings.push(message);
      },
    });
    await ui.command({ kind: "login", provider: "openai", key: "sk-x" }, { isPrivate: true, messageId: 1 });
    expect(warnings).toContain("cant delete");
    await ui.callback(["lp", "1"], true);
    expect(await ui.text("sk-secret", { isPrivate: true, messageId: 9 })).toBe(true);
    expect(warnings.filter((message) => message === "cant delete").length).toBe(2);
  });

  it("reports oauth status failures while polling", async () => {
    const warnings: string[] = [];
    let n = 0;
    const ui = createAccountsUi({
      accounts: {
        ...fakeAccounts([]),
        startOauth: () => Promise.resolve({ attemptId: "a1", url: "https://login.test", instructions: "", needsCode: false }),
        oauthStatus: () => {
          n += 1;
          if (n === 1) return Promise.reject(new Error("status down"));
          return Promise.resolve({ status: "complete" });
        },
      },
      locale: "en",
      send: () => Promise.resolve(),
      remove: () => Promise.resolve(),
      warn: (message) => {
        warnings.push(message);
      },
      pollMs: 1,
    });
    await ui.callback(["lp", "0"], true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(warnings).toContain("status down");
  });

  it("completes oauth with a pasted code", async () => {
    const { ui, calls, sent } = setup();
    await ui.callback(["lp", "0"], true);
    expect(sent.at(-1)).toContain("https://login.test");
    await ui.text("CODE1", { isPrivate: true, messageId: 2 });
    expect(calls).toEqual(["code:anthropic:a1:CODE1"]);
  });
});
