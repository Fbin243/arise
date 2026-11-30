import { describe, expect, test } from "bun:test";
import { itemEntries, rank, scoreOf, staticEntries, visibleEntries } from "./palette";
import { defaultBindings } from "./shortcuts";

const fixed = staticEntries(defaultBindings());

describe("palette", () => {
  test("lists every page and action without a query", () => {
    const labels = visibleEntries("", fixed, []).map((e) => e.label);
    expect(labels).toContain("Quests");
    expect(labels).toContain("Preferences");
    expect(labels).toContain("New quest");
  });

  test("shows the shortcut of a page", () => {
    expect(fixed.find((e) => e.label === "Pipelines")?.binding).toBe("g p");
  });

  test("prefix matches rank before substring matches", () => {
    expect(scoreOf("log", "Logs", "")).toBe(0);
    expect(scoreOf("og", "Logs", "")).toBe(2);
    expect(scoreOf("zzz", "Logs", "")).toBeNull();
  });

  test("items are searchable only with a query", () => {
    const items = itemEntries([{ tab: "agents", id: "reviewer", label: "reviewer", hint: "Agents" }]);
    expect(visibleEntries("", fixed, items).some((e) => e.key.startsWith("item:"))).toBe(false);
    expect(visibleEntries("review", fixed, items)[0]?.key).toBe("item:agents:reviewer");
  });

  test("hint text still matches", () => {
    const items = itemEntries([{ tab: "agents", id: "x", label: "x", hint: "Agents" }]);
    expect(rank("agents", items).length).toBe(1);
  });
});
