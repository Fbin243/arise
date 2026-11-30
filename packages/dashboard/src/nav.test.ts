import { expect, test } from "bun:test";
import { NAV } from "./nav";

test("the settings tab is labelled Preferences", () => {
  const items = NAV.flatMap((group) => group.items);
  expect(items.find((item) => item.tab === "settings")?.label).toBe("Preferences");
});
