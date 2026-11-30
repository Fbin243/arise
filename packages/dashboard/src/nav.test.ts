import { expect, test } from "bun:test";
import { NAV } from "./nav";

test("the settings tab is labelled Preferences", () => {
  const items = NAV.flatMap((group) => group.items);
  expect(items.find((item) => item.tab === "settings")?.label).toBe("Preferences");
});

test("Triggers sits in Work and the go shortcut targets it", async () => {
  const { ACTIONS } = await import("./shortcuts");
  const work = NAV.find((group) => group.label === "Work");
  expect(work?.items.map((item) => item.tab)).toContain("triggers");
  expect(ACTIONS.find((action) => action.id === "go.triggers")?.tab).toBe("triggers");
});

test("Sessions is no longer a navigation entry or shortcut", async () => {
  const { ACTION_IDS } = await import("./shortcuts");
  expect(NAV.flatMap((group) => group.items).some((item) => item.label === "Sessions")).toBe(false);
  expect(ACTION_IDS.map(String)).not.toContain("go.sessions");
});
