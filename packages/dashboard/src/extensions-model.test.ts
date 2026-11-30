import { describe, expect, it } from "bun:test";
import type { ModuleView, PackView } from "./api";
import { anchorOf, groupExtensions, isPackId, packMatches, packText, requirementsOf } from "./extensions-model";

function integration(id: string, status: string, pack: string | null): ModuleView {
  return { id, status, pack: pack === null ? null : { id: pack, enabled: true, status: "active" } } as ModuleView;
}

function pack(id: string, tier: PackView["tier"], over: Partial<PackView> = {}): PackView {
  return {
    id,
    tier,
    description: "",
    config: {},
    provides: {},
    warnings: [],
    problems: [],
    requires: { packs: {}, sources: {}, env: [], bins: [], integrations: [] },
    ...over,
  } as PackView;
}

describe("extensions model", () => {
  it("nests a bundled pack under its integration and keeps it out of the installed list", () => {
    const integrations = [integration("code", "active", "arise/code"), integration("telegram", "invalid", null)];
    const packs = [pack("arise/code", "builtin"), pack("acme/kit", "user"), pack("arise/orphan", "builtin")];
    const { groups, installed } = groupExtensions(integrations, packs);
    expect(groups.map((g) => [g.ext.id, g.bundled?.id])).toEqual([
      ["code", "arise/code"],
      ["telegram", undefined],
    ]);
    expect(installed.map((p) => p.id)).toEqual(["acme/kit", "arise/orphan"]);
  });

  it("classifies required integrations as ok, disabled or missing", () => {
    const needs = pack("acme/kit", "user", {
      requires: { packs: {}, sources: {}, env: [], bins: [], integrations: ["code", "github", "ghost"] },
    });
    const integrations = [integration("code", "active", null), integration("github", "disabled", null)];
    expect(requirementsOf(needs, integrations)).toEqual([
      { id: "code", state: "ok" },
      { id: "github", state: "disabled" },
      { id: "ghost", state: "missing" },
    ]);
  });

  it("tells pack ids from integration ids and builds anchors", () => {
    expect(isPackId("acme/kit")).toBe(true);
    expect(isPackId("code")).toBe(false);
    expect(anchorOf("code")).toBe("extension-code");
  });

  it("searches id, description, provided entries, and warnings", () => {
    const p = pack("acme/kit", "user", {
      description: "Review helper",
      provides: { agents: ["reviewer"] },
      warnings: ["needs github"],
    });
    expect(packText(p)).toContain("agents: reviewer");
    for (const term of ["acme", "review helper", "reviewer", "needs github", "  "]) expect(packMatches(p, term)).toBe(true);
    expect(packMatches(p, "absent")).toBe(false);
  });

  it("filters a 300-pack list without scanning more than once per pack", () => {
    const packs = Array.from({ length: 300 }, (_, i) => pack(`acme/p${String(i)}`, "user", { description: i === 299 ? "needle" : "plain" }));
    const started = performance.now();
    const hits = packs.filter((p) => packMatches(p, "needle"));
    expect(hits.map((p) => p.id)).toEqual(["acme/p299"]);
    expect(performance.now() - started).toBeLessThan(250);
    expect(groupExtensions([], packs).installed).toHaveLength(300);
  });
});
