import { describe, expect, it } from "bun:test";
import { scanPath } from "./forbidden-paths-scan.ts";

describe("forbidden paths", () => {
  for (const path of [
    "shadows",
    "shadows/me/notes.md",
    "nested/shadows/me.md",
    "local",
    "local/x.ts",
    "nested/local/x.ts",
    "conf/dev.local.yaml",
    ".arise",
    ".arise/agents/x.yaml",
    "nested/.arise/agents/x.yaml",
  ]) {
    it(`rejects ${path}`, () => {
      expect(scanPath(path).length).toBeGreaterThan(0);
    });
  }

  for (const path of [".arise/config.yaml", "nested/.arise/config.yaml", "packages/core/src/locale.ts", "docs/shadows.md", "README.md"]) {
    it(`allows ${path}`, () => {
      expect(scanPath(path)).toEqual([]);
    });
  }
});
