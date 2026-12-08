import { describe, expect, it } from "bun:test";
import type { ModuleView } from "./api.js";
import { formatIntegration, formatQuestLine } from "./format.js";

function view(over: Partial<ModuleView>): ModuleView {
  return {
    id: "code",
    status: "active",
    running: false,
    problems: [],
    pack: null,
    enabledBy: "module",
    conflicts: [],
    dependents: [],
    ...over,
  } as ModuleView;
}

describe("formatIntegration", () => {
  it("prints one line for an integration without a bundled pack", () => {
    expect(formatIntegration(view({}))).toBe("code         active");
  });

  it("adds the bundled pack, its dependents and conflicts", () => {
    const text = formatIntegration(
      view({
        pack: { id: "arise/code", enabled: false, status: "disabled" },
        dependents: ["acme/review"],
        conflicts: ["packs.arise/code.enabled=false overrides modules.code.enabled=true"],
      }),
    ).split("\n");
    expect(text).toEqual([
      "code         active",
      "  pack arise/code [disabled]",
      "  used by acme/review",
      "  conflict: packs.arise/code.enabled=false overrides modules.code.enabled=true",
    ]);
  });
});

it("labels stopped quests separately from successfully completed quests", () => {
  const quest = {
    id: "quest-id",
    title: "Stopped work",
    status: "terminated",
    lane: "terminated" as const,
    costUsd: 0,
    needsHumanReason: null,
    facts: {},
  };
  expect(formatQuestLine(quest)).toContain("Terminated");
  expect(formatQuestLine(quest)).not.toContain("Quest done");
  expect(formatQuestLine({ ...quest, status: "done", lane: "done" })).toContain("Quest done");
});
