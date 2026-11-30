import { expect, test } from "bun:test";
import type { EntryView } from "../api";
import { channelsConfig } from "./registry-configs";

function entry(value: EntryView["value"]): EntryView {
  return { id: "c", source: "user", origin: null, enabled: true, path: "channels/c.yaml", value, problems: [], warnings: [] };
}

test("channel describe reads the lowered run field returned by the API", () => {
  expect(channelsConfig.describe?.(entry({ run: "scripts/n.py", args: ["a", "b"] }))).toBe("scripts/n.py a b");
  expect(channelsConfig.describe?.(entry({ run: "scripts/n.py", args: [] }))).toBe("scripts/n.py");
});
