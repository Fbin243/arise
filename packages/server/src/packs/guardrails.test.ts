import { expect, test } from "bun:test";
import { join } from "node:path";
import { discoverPacks } from "./discover.js";
import { guardrailEntry } from "./guardrails.js";
import { fixture, install, manifestText, remote, writeTree } from "./test-support.js";

test("guardrail lookup handles namespace, ambiguity, precedence, disabled entries and unsafe ids", async () => {
  const f = fixture();
  for (const id of ["a/one", "b/two"]) {
    remote(f, id, [
      {
        tag: "v1",
        files: {
          "arise-pack.yaml": manifestText({ id }),
          "guardrails/check.yaml": "points: [beforeStep]\nrun: scripts/check.py\n",
          "scripts/check.py": 'print(\'{"decision":"allow"}\')\n',
        },
      },
    ]);
    await install(f, `github:${id}@v1`);
  }
  const discover = (settings = {}) =>
    discoverPacks({
      home: f.home,
      projectDir: f.project,
      moduleLayers: [],
      settings,
      apiVersion: 2,
    });
  const packs = discover();
  expect(guardrailEntry(packs, f.home, f.project, "a/one:check")).toMatchObject({
    path: join(f.home, "packs/a/one/1.0.0/guardrails/check.yaml"),
    origin: "pack:a/one@1.0.0",
  });
  expect(() => guardrailEntry(packs, f.home, f.project, "check")).toThrow("ambiguous between a/one:check, b/two:check");
  expect(guardrailEntry(packs, f.home, null, "missing")).toBeUndefined();
  expect(guardrailEntry(packs, f.home, null, "unknown/pack:check")).toBeUndefined();
  expect(guardrailEntry(discover({ "a/one": { enabled: false, config: {} } }), f.home, null, "a/one:check")).toBeUndefined();
  expect(() => guardrailEntry(packs, f.home, null, "../check")).toThrow("invalid guardrail id");
  writeTree(f.home, { "guardrails/check.yml": "points: [beforeStep]\nrun: user.py\n" });
  expect(guardrailEntry(packs, f.home, f.project, "a/one:check")?.origin).toBe("user");
  writeTree(join(f.project, ".arise"), { "guardrails/check.yaml": "points: [beforeStep]\nrun: project.py\n" });
  expect(guardrailEntry(packs, f.home, f.project, "check")?.origin).toBe("project");
  expect(guardrailEntry(packs, null, null, "a/one:check")?.origin).toBe("pack:a/one@1.0.0");
});
