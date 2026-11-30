import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRegistries, standardLayers } from "@arise/core";
import { registryWarnings } from "./registry-warnings.js";

test("reports unknown opencode tool ids and accepts real toggles", () => {
  const home = mkdtempSync(join(tmpdir(), "arise-warn-"));
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  mkdirSync(join(home, "agents"));
  writeFileSync(
    join(home, "agents", "w.yaml"),
    "model: p/m\nruntimeOptions:\n  opencode:\n    tools:\n      lnt: true\n      webfetch: true\n",
  );
  const warnings = registryWarnings(loadRegistries(standardLayers(home, null, "/nonexistent")));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('"lnt"');
});
