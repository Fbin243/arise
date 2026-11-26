import { describe, expect, it } from "bun:test";
import { appearanceOf, applyAppearance, APPEARANCE_PROPERTIES, MONO_FONT_STACKS, resolveTheme, UI_FONT_STACKS } from "./appearance";
import { DEFAULT_SETTINGS } from "./settings";
import { formatTime, timeOptions } from "./time";

describe("appearanceOf", () => {
  it("maps defaults to attributes and properties", () => {
    const result = appearanceOf(DEFAULT_SETTINGS, false);
    expect(result.attributes).toEqual({
      "data-theme": "system",
      "data-density": "compact",
      "data-motion": "system",
      "data-caps": "on",
      "data-sidebar": "open",
    });
    expect(result.properties["font-size"]).toBe(`${(12 * 16) / 14}px`);
    expect(result.properties["--font-ui"]).toBe(UI_FONT_STACKS.display.body);
    expect(result.properties["--font-heading"]).toBe(UI_FONT_STACKS.display.heading);
    expect(result.properties["--font-mono"]).toBe(MONO_FONT_STACKS.plex);
    expect(result.properties["--leading-body"]).toBe("1.5");
    expect(result.properties["--color-accent"]).toBeUndefined();
  });

  it("resolves the follow-OS theme", () => {
    expect(resolveTheme("auto", true)).toBe("light");
    expect(resolveTheme("auto", false)).toBe("system");
    expect(resolveTheme("jade", true)).toBe("jade");
    expect(appearanceOf({ ...DEFAULT_SETTINGS, theme: "auto" }, true).attributes["data-theme"]).toBe("light");
  });

  it("scales the root font size and reflects switches", () => {
    const result = appearanceOf(
      {
        ...DEFAULT_SETTINGS,
        fontSize: 20,
        leading: "compact",
        caps: false,
        motion: "reduce",
        sidebarCollapsed: true,
        density: "compact",
        laneWidth: 300,
      },
      false,
    );
    expect(result.properties["font-size"]).toBe(`${(20 * 16) / 14}px`);
    expect(result.properties["--leading-body"]).toBe("1.35");
    expect(result.properties["--lane-min"]).toBeUndefined();
    expect(result.attributes["data-caps"]).toBe("off");
    expect(result.attributes["data-motion"]).toBe("reduce");
    expect(result.attributes["data-sidebar"]).toBe("collapsed");
    expect(result.attributes["data-density"]).toBe("compact");
  });

  it("derives accent variants from a custom accent", () => {
    const dark = appearanceOf({ ...DEFAULT_SETTINGS, accent: "#336699" }, false).properties;
    const light = appearanceOf({ ...DEFAULT_SETTINGS, theme: "light", accent: "#336699" }, false).properties;
    expect(dark["--color-accent"]).toBe("#336699");
    expect(dark["--color-accent-hi"]).not.toBe(light["--color-accent-hi"]);
    expect(dark["--color-accent-ink"]).toBe("#ffffff");
    expect(appearanceOf({ ...DEFAULT_SETTINGS, accent: "#ffee88" }, false).properties["--color-accent-ink"]).toBe("#05080d");
  });
});

describe("applyAppearance", () => {
  it("writes attributes, sets known properties and removes stale ones", () => {
    const attrs: Record<string, string> = {};
    const style: Record<string, string> = { "--color-accent": "#123456", "--other": "keep" };
    const root = {
      setAttribute: (n: string, v: string) => {
        attrs[n] = v;
      },
      style: {
        setProperty: (n: string, v: string) => {
          style[n] = v;
        },
        removeProperty: (n: string) => {
          const old = style[n] ?? "";
          delete style[n];
          return old;
        },
      },
    };
    applyAppearance(root, appearanceOf(DEFAULT_SETTINGS, false));
    expect(attrs["data-theme"]).toBe("system");
    expect(style["--color-accent"]).toBeUndefined();
    expect(style["--other"]).toBe("keep");
    for (const name of APPEARANCE_PROPERTIES) {
      if (name !== "--color-accent" && name !== "--color-accent-hi" && name !== "--color-accent-ink") expect(style[name]).toBeDefined();
    }
  });
});

describe("time format", () => {
  it("maps the setting to Intl options", () => {
    expect(timeOptions("auto")).toEqual({});
    expect(timeOptions("12h")).toEqual({ hour12: true });
    expect(timeOptions("24h")).toEqual({ hour12: false });
  });

  it("formats with the chosen clock", () => {
    const ts = Date.UTC(2026, 0, 2, 15, 4, 5);
    expect(formatTime(ts, "12h")).toMatch(/PM|pm/);
    expect(formatTime(ts, "24h")).not.toMatch(/PM|AM/i);
  });
});
