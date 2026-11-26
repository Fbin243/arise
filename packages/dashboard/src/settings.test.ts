import { describe, expect, it } from "bun:test";
import {
  DEFAULT_SETTINGS,
  importSettings,
  loadSettings,
  parseSettings,
  saveSettings,
  serializeSettings,
  SETTINGS_KEY,
  type StorageLike,
} from "./settings";

function memory(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe("settings load and save", () => {
  it("returns defaults with no storage or no entry", () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memory())).toEqual(DEFAULT_SETTINGS);
  });

  it("defaults to 12px without replacing a saved font size", () => {
    expect(DEFAULT_SETTINGS.fontSize).toBe(12);
    expect(loadSettings(null).fontSize).toBe(12);
    expect(loadSettings(memory()).fontSize).toBe(12);
    expect(parseSettings({ theme: "jade" }).settings.fontSize).toBe(12);
    expect(parseSettings({ fontSize: 99 }).settings.fontSize).toBe(12);
    for (const fontSize of [10, 14, 20]) {
      const store = memory({ [SETTINGS_KEY]: JSON.stringify({ fontSize }) });
      expect(loadSettings(store).fontSize).toBe(fontSize);
    }
  });

  it("round-trips a saved value", () => {
    const store = memory();
    const next = {
      ...DEFAULT_SETTINGS,
      theme: "ember" as const,
      fontSize: 17,
      accent: "#ff8800",
      shortcuts: { "go.agents": "g z", help: null },
    };
    expect(saveSettings(store, next)).toBe(true);
    expect(loadSettings(store)).toEqual(next);
  });

  it("falls back to defaults on corrupt JSON", () => {
    expect(loadSettings(memory({ [SETTINGS_KEY]: "{not json" }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memory({ [SETTINGS_KEY]: "42" }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memory({ [SETTINGS_KEY]: "null" }))).toEqual(DEFAULT_SETTINGS);
  });

  it("salvages valid fields and resets bad ones", () => {
    const raw = JSON.stringify({ theme: "jade", fontSize: 99, uiFont: "comic", caps: "yes", laneWidth: 240, accent: "red" });
    const loaded = loadSettings(memory({ [SETTINGS_KEY]: raw }));
    expect(loaded.theme).toBe("jade");
    expect(loaded.laneWidth).toBe(240);
    expect(loaded.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(loaded.uiFont).toBe(DEFAULT_SETTINGS.uiFont);
    expect(loaded.caps).toBe(true);
    expect(loaded.accent).toBeNull();
  });

  it("survives a storage that throws", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(broken, DEFAULT_SETTINGS)).toBe(false);
  });
});

describe("settings validation", () => {
  it("rejects non-integers and out-of-range numbers", () => {
    expect(parseSettings({ fontSize: 14.5 }).problems).toEqual(["fontSize: invalid value"]);
    expect(parseSettings({ fontSize: 9 }).problems).toHaveLength(1);
    expect(parseSettings({ laneWidth: 500 }).problems).toHaveLength(1);
    expect(parseSettings({ fontSize: 20 }).problems).toHaveLength(0);
  });

  it("normalises accent colours", () => {
    expect(parseSettings({ accent: "#AABBCC" }).settings.accent).toBe("#aabbcc");
    expect(parseSettings({ accent: "#abc" }).problems).toHaveLength(1);
  });

  it("drops unknown, invalid and conflicting shortcut overrides", () => {
    const result = parseSettings({
      shortcuts: { nope: "x", "go.agents": "g z", "go.keys": "ctrl+shift", "go.logs": "g z", "go.config": "g", help: null, focusPrompt: "n" },
    });
    expect(result.settings.shortcuts).toEqual({ "go.agents": "g z", help: null });
    expect(result.problems).toContain("shortcuts.nope: unknown action");
    expect(result.problems).toContain("shortcuts.go.keys: invalid binding");
    expect(result.problems.some((p) => p.startsWith("shortcuts.go.logs: conflicts with"))).toBe(true);
    expect(result.problems.some((p) => p.startsWith("shortcuts.go.config: conflicts with"))).toBe(true);
  });

  it("flags an unsupported version", () => {
    expect(parseSettings({ version: 2, theme: "jade" }).problems).toContain("version: unsupported");
  });

  it("resets removed shortcut ids instead of migrating overrides", () => {
    const raw = JSON.stringify({ shortcuts: { "go.bots": "g z", "go.notifiers": "g x", "go.quests": "g v" } });
    const loaded = loadSettings(memory({ [SETTINGS_KEY]: raw }));
    expect(loaded.shortcuts).toEqual({ "go.quests": "g v" });
  });
});

describe("settings import and export", () => {
  it("imports an exported file", () => {
    const text = serializeSettings({ ...DEFAULT_SETTINGS, theme: "shadow", sidebarCollapsed: true });
    const result = importSettings(text);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.settings.theme).toBe("shadow");
  });

  it("rejects invalid JSON, wrong shapes and unknown content", () => {
    expect(importSettings("nope")).toEqual({ ok: false, errors: ["Not valid JSON"] });
    expect(importSettings("[]").ok).toBe(false);
    expect(importSettings("{}")).toEqual({ ok: false, errors: ["No recognised settings found"] });
    const bad = importSettings('{"theme":"neon"}');
    expect(bad).toEqual({ ok: false, errors: ["theme: invalid value"] });
  });
});
