import { expect, test } from "bun:test";
import type { EntryView } from "../api";
import { channelsConfig, toolsConfig } from "./registry-configs";

function entry(value: EntryView["value"]): EntryView {
  return { id: "c", source: "user", origin: null, enabled: true, path: "channels/c.yaml", value, problems: [], warnings: [] };
}

test("channel describe reads the lowered run field returned by the API", () => {
  expect(channelsConfig.describe?.(entry({ run: "scripts/n.py", args: ["a", "b"] }))).toBe("scripts/n.py a b");
  expect(channelsConfig.describe?.(entry({ run: "scripts/n.py", args: [] }))).toBe("scripts/n.py");
});

test("the tool template does not use unsubstituted placeholders", () => {
  expect(JSON.stringify(toolsConfig.template.value)).not.toContain("{{");
  expect(toolsConfig.template.raw).not.toContain("{{");
});

test("the channel form no longer offers the ignored receive field", () => {
  expect((channelsConfig.fields ?? []).map((field) => field.key)).not.toContain("receive");
});
