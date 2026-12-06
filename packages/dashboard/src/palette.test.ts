import { describe, expect, test } from "bun:test";
import { itemEntries, PALETTE_LIMIT, rank, scoreOf, staticEntries, visibleEntries } from "./palette";
import { defaultKeymap } from "./keymap";

const fixed = staticEntries(defaultKeymap());

describe("palette", () => {
  const items = itemEntries([
    { tab: "quests", id: "QID-A1", label: "Quest notes", hint: "Quest planning running" },
    { tab: "agents", id: "qid-reviewer", label: "qid-reviewer", hint: "Agent" },
  ]);

  test.each([
    ["empty", "", fixed.map((entry) => entry.key)],
    ["whitespace only", " \t\n", fixed.map((entry) => entry.key)],
    ["ordinary text", " QuEsT ", ["page:quests", "item:quests:QID-A1", "command:newQuest"]],
    ["ID prefix with a text match", "QID", ["item:agents:qid-reviewer"]],
    ["ID prefix without a text match", "QID-A", []],
    ["unknown ID", "QID-Z9", []],
    ["wrong ID case", "qid-a1", []],
    ["interior whitespace", "QID- A1", []],
  ])("keeps existing results for %s queries", (_name, query, keys) => {
    expect(visibleEntries(query, fixed, items).map((entry) => entry.key)).toEqual(keys);
  });

  test("promotes the exact quest once and counts it toward the result limit", () => {
    const id = "QID-A1";
    const label = `Review ${id}`;
    const [exact] = itemEntries([{ tab: "quests", id, label, hint: "Quest planning running" }]);
    if (exact === undefined) throw new Error("Missing exact quest fixture");
    const competitors = itemEntries([
      { tab: "agents", id: "competitor", label: `${id} reviewer`, hint: "Agent" },
      ...Array.from({ length: 10_000 }, (_, index) => ({
        tab: "quests" as const, id: `other-${index}`, label, hint: "Quest planning running",
      })),
    ]);
    const candidates = [exact, ...competitors];
    const shown = visibleEntries(` \t${id}\n`, fixed, candidates);

    expect(rank(id, candidates).slice(0, 2).map((entry) => entry.key)).toEqual(["item:agents:competitor", exact.key]);
    expect(shown[0]).toBe(exact);
    expect(shown[0]?.target).toEqual({ kind: "tab", tab: "quests", id });
    expect(shown.filter((entry) => entry.key === exact.key)).toHaveLength(1);
    expect(shown).toHaveLength(PALETTE_LIMIT);
    expect(shown.slice(1)).toEqual(competitors.slice(0, PALETTE_LIMIT - 1));
  });

  test("shows the keys of a page", () => {
    expect(fixed.find((e) => e.label === "Pipelines")?.keys).toEqual(["g p"]);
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
