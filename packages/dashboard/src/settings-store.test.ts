import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { DEFAULT_SETTINGS, SETTINGS_KEY } from "./settings";
import { getSettings, replaceSettings, resetSettings, setShortcut, subscribeSettings, updateSettings } from "./settings-store";

type Listener = (event: StorageEvent) => void;

interface FakeWindow {
  localStorage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void };
  addEventListener: (type: string, listener: Listener) => void;
  removeEventListener: (type: string, listener: Listener) => void;
}

const data = new Map<string, string>();
const storageListeners = new Set<Listener>();
const globals = globalThis as { window?: FakeWindow };

beforeEach(() => {
  data.clear();
  storageListeners.clear();
  globals.window = {
    localStorage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    addEventListener: (_type, listener) => void storageListeners.add(listener),
    removeEventListener: (_type, listener) => void storageListeners.delete(listener),
  };
  resetSettings();
});

afterEach(() => {
  resetSettings();
  delete globals.window;
});

function stored(): Record<string, unknown> {
  return JSON.parse(data.get(SETTINGS_KEY) ?? "{}") as Record<string, unknown>;
}

describe("settings store", () => {
  it("persists updates and keeps untouched fields", () => {
    updateSettings({ theme: "jade", fontSize: 14 });
    expect(getSettings().theme).toBe("jade");
    expect(getSettings().caps).toBe(DEFAULT_SETTINGS.caps);
    expect(stored()["theme"]).toBe("jade");
    expect(stored()["fontSize"]).toBe(14);
  });

  it("resets to defaults and replaces wholesale", () => {
    updateSettings({ theme: "ember" });
    resetSettings();
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    replaceSettings({ ...DEFAULT_SETTINGS, density: "comfortable" });
    expect(getSettings().density).toBe("comfortable");
  });

  it("sets and clears shortcut overrides", () => {
    setShortcut("go.quests", "x");
    expect(getSettings().shortcuts["go.quests"]).toBe("x");
    setShortcut("go.quests", null);
    expect(getSettings().shortcuts["go.quests"]).toBeNull();
    setShortcut("go.quests", undefined);
    expect("go.quests" in getSettings().shortcuts).toBe(false);
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    let calls = 0;
    const off = subscribeSettings(() => {
      calls += 1;
    });
    updateSettings({ caps: false });
    expect(calls).toBe(1);
    off();
    expect(storageListeners.size).toBe(0);
    updateSettings({ caps: true });
    expect(calls).toBe(1);
  });

  it("reloads from storage on a storage event for its key only", () => {
    let calls = 0;
    const off = subscribeSettings(() => {
      calls += 1;
    });
    data.set(SETTINGS_KEY, JSON.stringify({ version: 1, theme: "light" }));
    for (const listener of storageListeners) listener({ key: "other" } as StorageEvent);
    expect(calls).toBe(0);
    for (const listener of storageListeners) listener({ key: SETTINGS_KEY } as StorageEvent);
    expect(calls).toBe(1);
    expect(getSettings().theme).toBe("light");
    off();
  });
});
