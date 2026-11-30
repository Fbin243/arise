import { describe, expect, test } from "bun:test";
import type { LoadedPack } from "../packs/discover.js";
import { conflictsOf, dependentsOf } from "./integration-view.js";

function pack(id: string, tier: LoadedPack["tier"], integrations: string[]): LoadedPack {
  return { id, tier, manifest: { requires: { integrations } } } as LoadedPack;
}

describe("integration view helpers", () => {
  test("no pack override means no conflict", () => {
    expect(conflictsOf("code", "arise/code", false, undefined)).toEqual([]);
  });

  test("a differing pack override is reported with the deprecation", () => {
    expect(conflictsOf("code", "arise/code", true, false)).toEqual([
      "packs.arise/code.enabled=false overrides modules.code.enabled=true",
      "packs.arise/code.enabled is deprecated; use modules.code.enabled",
    ]);
  });

  test("an agreeing or sole pack override is only deprecated", () => {
    const note = ["packs.arise/code.enabled is deprecated; use modules.code.enabled"];
    expect(conflictsOf("code", "arise/code", true, true)).toEqual(note);
    expect(conflictsOf("code", "arise/code", undefined, false)).toEqual(note);
  });

  test("dependents are the non-bundled packs that require the integration", () => {
    const packs = [pack("arise/github", "builtin", ["github"]), pack("acme/a", "user", ["github"]), pack("acme/b", "user", ["code"])];
    expect(dependentsOf("github", packs)).toEqual(["acme/a"]);
  });
});
