import { API_VERSION } from "@arise/sdk/plugin";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { discoverPacks } from "./discover.js";
import { guardrailEntry, listGuardrails } from "./guardrails.js";
import { fixture, install, manifestText, remote, writeTree } from "./test-support.js";

test("discovery disables packs that require a different API major", () => {
  const f = fixture();
  const dir = join(f.root, "incompatible");
  writeTree(dir, { "arise-pack.yaml": manifestText({ arise: ">=2.0 <3" }) });
  const packs = discoverPacks({
    home: null,
    projectDir: null,
    moduleLayers: [{ dir, source: "builtin" }],
    settings: {},
    apiVersion: API_VERSION,
  });
  expect(packs[0]?.enabled).toBe(false);
  expect(packs[0]?.problems).toContain("pack acme/hello@1.0.0 needs arise >=2.0 <3, this daemon implements API 1");
  writeTree(dir, { "arise-pack.yaml": manifestText() });
  expect(
    discoverPacks({
      home: null,
      projectDir: null,
      moduleLayers: [{ dir, source: "builtin" }],
      settings: {},
      apiVersion: API_VERSION,
    })[0]?.enabled,
  ).toBe(true);
});

test("guardrail lookup handles namespace, ambiguity, precedence, disabled entries and unsafe ids", async () => {
  const f = fixture();
  for (const id of ["a/one", "b/two"]) {
    remote(f, id, [
      {
        tag: "v1",
        files: {
          "arise-pack.yaml": manifestText({ id }),
          "guardrails/check.yaml": "run: scripts/check.py\non:\n  - beforeStep\n",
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
      apiVersion: API_VERSION,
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
  writeTree(f.home, { "guardrails/check.yml": "on: [beforeStep]\nrun: user.py\n" });
  expect(guardrailEntry(packs, f.home, f.project, "a/one:check")?.origin).toBe("user");
  writeTree(join(f.project, ".arise"), { "guardrails/check.yaml": "run: project.py\non:\n  - beforeStep\n" });
  expect(guardrailEntry(packs, f.home, f.project, "check")?.origin).toBe("project");
  expect(guardrailEntry(packs, null, null, "a/one:check")?.origin).toBe("pack:a/one@1.0.0");
});

test("lists guardrails from project, user and packs and marks shadowed ones", () => {
  const f = fixture();
  const dir = join(f.root, "pack-a");
  writeTree(dir, {
    "arise-pack.yaml": manifestText({ id: "a/one" }),
    "guardrails/check.yaml": "run: scripts/check.py\non:\n  - beforeStep\n",
    "guardrails/only-pack.yml": "run: scripts/p.py\non:\n  - afterStep\n",
    "guardrails/notes.txt": "ignored",
    "guardrails/bad name.yaml": "ignored",
  });
  const packs = discoverPacks({
    home: null,
    projectDir: null,
    moduleLayers: [{ dir, source: "builtin" }],
    settings: {},
    apiVersion: API_VERSION,
  });
  writeTree(f.home, { "guardrails/check.yaml": "run: u.py\non: [beforeStep]\n", "guardrails/mine.yml": "run: m.py\non: [afterAgent]\n" });
  writeTree(join(f.project, ".arise"), { "guardrails/check.yaml": "run: p.py\non: [beforeStep]\n" });
  const rows = listGuardrails(packs, f.home, f.project).map((row) => `${row.id}|${row.origin.split(":")[0]}|${row.shadowedBy ?? "-"}`);
  expect(rows).toEqual(["check|project|-", "check|user|project", "mine|user|-", "a/one:check|pack|project", "a/one:only-pack|pack|-"]);
  expect(listGuardrails([], null, null)).toEqual([]);
  expect(
    listGuardrails(
      discoverPacks({
        home: null,
        projectDir: null,
        moduleLayers: [{ dir, source: "builtin" }],
        settings: { "a/one": { enabled: false, config: {} } },
        apiVersion: API_VERSION,
      }),
      null,
      null,
    ),
  ).toEqual([]);
});
