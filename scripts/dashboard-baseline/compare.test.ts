import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, attribute, config, quests } from "./attribute";
import { counting, pin, type Run } from "./build";
import { checkReport, compare } from "./compare";
import type { Inventory } from "./plugin";

const shell = "shell";
const entry = "index.html";
const otherRoute = "<tree>/packages/dashboard/src/pages/Other.tsx";
const sharedEditor = "editor";
const lazy = "lazy";
const candidate = { file: "main.js", id: config, renderedLength: 5 };

const settings = {
  mode: "production",
  base: "/",
  target: false,
  minify: false,
  cssMinify: false,
  cssCodeSplit: true,
  sourcemap: false,
  modulePreload: false,
  outDir: "dist",
} satisfies Inventory["settings"];

const inventory: Inventory = {
  settings,
  chunks: [
    {
      file: "main.js",
      facade: entry,
      imports: [],
      dynamicImports: ["lazy.js"],
      modules: [
        [config, 5],
        [sharedEditor, 50],
        [shell, 10],
      ],
    },
    { file: "lazy.js", facade: lazy, imports: [], dynamicImports: [], modules: [[lazy, 100]] },
  ],
  sources: [
    { id: entry, imports: [app], dynamicImports: [] },
    { id: app, imports: [config, quests, otherRoute, shell], dynamicImports: [] },
    { id: shell, imports: [], dynamicImports: [] },
    { id: config, imports: [shell, sharedEditor], dynamicImports: [lazy] },
    { id: quests, imports: [], dynamicImports: [] },
    { id: otherRoute, imports: [], dynamicImports: [sharedEditor] },
    { id: sharedEditor, imports: [], dynamicImports: [] },
    { id: lazy, imports: [], dynamicImports: [] },
  ],
};

const fixture: Run = {
  inventory,
  metadata: {
    commit: pin,
    lockfileSha256: "fixture",
    platform: "fixture",
    bun: "fixture",
    node: "fixture",
    vite: "fixture",
    commands: [],
    environment: {},
    counting,
  },
  manifest: { [entry]: { file: "main.js", dynamicImports: [lazy] }, [lazy]: { file: "lazy.js" } },
  measurement: {
    roots: { scripts: ["main.js"], modulepreloads: [] },
    initial: { files: ["main.js"], totals: { files: 1, raw: 0, gzip: 0 } },
    dist: { files: [], totals: { files: 0, raw: 0, gzip: 0 } },
  },
};

const report = { decision: "experiment", firstConfigVisitTradeoff: "Could move loading work to the first visit.", candidates: [candidate] };

test("separates Config from startup and checks other routes' dynamic consumers", () => {
  const result = attribute(inventory, fixture.measurement);
  expect(result.candidates).toEqual([candidate]);
  expect(result.chunks).toEqual({ "main.js": "initial", "lazy.js": "dynamic-only" });
  expect(result.groups).toContainEqual({
    path: "initial",
    startup: "none",
    quests: "none",
    config: "static",
    other: "dynamic-only",
    modules: 1,
    length: 50,
  });
  expect(result.groups).toContainEqual({
    path: "dynamic-only",
    startup: "none",
    quests: "none",
    config: "dynamic-only",
    other: "none",
    modules: 1,
    length: 100,
  });
});

test("requires report fields and checks candidates against both builds, including rendered lengths", () => {
  const same = compare(fixture, fixture);
  expect(same.identical).toBe(true);
  expect(() => checkReport(report, same)).not.toThrow();
  expect(() => checkReport({ ...report, firstConfigVisitTradeoff: "" }, same)).toThrow("first-Config-visit tradeoff");
  expect(() => checkReport({ candidates: [] }, same)).toThrow("requires decision");
  expect(() => checkReport({ ...report, candidates: [] }, same)).toThrow("same documented candidates");
  expect(() => checkReport({ ...report, decision: "ship now" }, same)).toThrow("Decision must be");
  const changed = structuredClone(fixture);
  const main = changed.inventory.chunks.find(({ file }) => file === "main.js");
  if (main === undefined) throw new Error("Missing fixture entry chunk");
  main.modules = [[config, 6]];
  const comparison = compare(fixture, changed);
  expect(comparison.differences.chunks.changed).toEqual(["main.js"]);
  expect(comparison.candidatesAgree).toBe(false);
  expect(() => checkReport(report, comparison)).toThrow("not attributable in both inventories");
  expect(() => checkReport({ ...report, decision: "inconclusive", candidates: [] }, comparison)).not.toThrow();
});

test("comparison identifies root, file and source changes even when no candidate changes", () => {
  const changed = structuredClone(fixture);
  changed.measurement.roots.modulepreloads = ["main.js"];
  changed.measurement.dist.files.push({ file: "index.html", raw: 10, gzip: 30, sha256: "fixture" });
  changed.inventory.sources.push({ id: "orphan", imports: [], dynamicImports: [] });
  const result = compare(fixture, changed);
  expect(result.identical).toBe(false);
  expect(result.candidatesAgree).toBe(true);
  expect(result.differences.modulepreloadRoots.onlyB).toEqual(["main.js"]);
  expect(result.differences.distFiles.onlyB).toEqual(["index.html"]);
  expect(result.differences.sources.onlyB).toEqual(["orphan"]);
});

test("the diagnostic plugin writes normalized chunk and source edges outside dist", async () => {
  const { dashboardInventory } = await import("./plugin");
  const tree = mkdtempSync(join(tmpdir(), "arise-inventory-fixture-"));
  const source = join(tree, "packages/dashboard/src/main.ts");
  const generated = `\0${source}?generated`;
  const plugin = dashboardInventory();
  try {
    expect(plugin.config()).toEqual({ build: { manifest: true } });
    plugin.configResolved({ root: join(tree, "packages/dashboard"), mode: settings.mode, base: settings.base, build: settings });
    plugin.generateBundle.call(
      {
        getModuleIds: () => [source, generated],
        getModuleInfo: (id) => ({ importedIds: id === source ? [generated] : [], dynamicallyImportedIds: [] }),
      },
      {},
      {
        "main.js": {
          fileName: "main.js",
          type: "chunk",
          facadeModuleId: source,
          imports: ["dep.js"],
          dynamicImports: [],
          modules: { [source]: { renderedLength: 5 }, [generated]: { renderedLength: 2 } },
        },
        "logo.svg": { type: "asset" },
        "dep.js": { fileName: "dep.js", type: "chunk", facadeModuleId: null, imports: [], dynamicImports: [], modules: {} },
      },
    );
    const output = JSON.parse(readFileSync(join(tree, "dashboard-inventory.json"), "utf8"));
    const normalized = "<tree>/packages/dashboard/src/main.ts";
    expect(output.chunks).toEqual([
      { file: "dep.js", facade: null, imports: [], dynamicImports: [], modules: [] },
      {
        file: "main.js",
        facade: normalized,
        imports: ["dep.js"],
        dynamicImports: [],
        modules: [
          [`\0${normalized}?generated`, 2],
          [normalized, 5],
        ],
      },
    ]);
    expect(output.sources).toContainEqual({ id: normalized, imports: [`\0${normalized}?generated`], dynamicImports: [] });
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});
