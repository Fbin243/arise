import { expect, test } from "bun:test";
import { NAV } from "./nav";

test("the settings tab is labelled Preferences", () => {
  const items = NAV.flatMap((group) => group.items);
  expect(items.find((item) => item.tab === "settings")?.label).toBe("Preferences");
});

test("chat lives in the global bubble rather than the sidebar", () => {
  expect(NAV.flatMap((group) => group.items).some((item) => item.tab === "chat")).toBe(false);
});

test("Triggers sits in Work and the go shortcut targets it", async () => {
  const { ACTIONS } = await import("./keymap");
  const work = NAV.find((group) => group.label === "Work");
  expect(work?.items.map((item) => item.tab)).toContain("triggers");
  expect(ACTIONS.find((action) => action.id === "go.triggers")?.tab).toBe("triggers");
});

test("Sessions is no longer a navigation entry or shortcut", async () => {
  const { ACTION_IDS } = await import("./keymap");
  expect(NAV.flatMap((group) => group.items).some((item) => item.label === "Sessions")).toBe(false);
  expect(ACTION_IDS.map(String)).not.toContain("go.sessions");
});

test("Tools is hidden from the navigation but highlights Agents", async () => {
  const { navTabOf } = await import("./nav");
  expect(NAV.flatMap((group) => group.items).some((item) => item.tab === "tools")).toBe(false);
  expect(navTabOf("tools")).toBe("agents");
  expect(navTabOf("cron")).toBe("cron");
});

test("Guardrails sits in Build with a go shortcut", async () => {
  const { ACTIONS } = await import("./keymap");
  expect(NAV.find((group) => group.label === "Build")?.items.map((item) => item.tab)).toContain("guardrails");
  expect(ACTIONS.find((action) => action.id === "go.guardrails")?.keys).toEqual(["g d"]);
});
