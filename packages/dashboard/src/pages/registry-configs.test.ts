import { expect, test } from "bun:test";
import type { EntryView } from "../api";
import { agentsConfig, channelsConfig, toolsConfig, withAvatar } from "./registry-configs";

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

test("a new agent is seeded with a random avatar in both the form and the yaml", () => {
  const seed = agentsConfig.seed;
  if (seed === undefined) throw new Error("agents need a seed");
  const seeded = seed(agentsConfig.template);
  const avatar = seeded.value["avatar"];
  expect(avatar).toEqual({ animal: expect.any(String), color: expect.any(String) });
  expect(withAvatar(agentsConfig.template, () => 0).raw).toEndWith("avatar: { animal: wolf, color: monarch }\n");
  expect(agentsConfig.template.value["avatar"]).toBeUndefined();
});
