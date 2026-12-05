import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { htmlRoots, type Manifest, measure } from "./measure";

const manifest: Manifest = {
  "index.html": { file: "assets/main.js", imports: ["_shared"], dynamicImports: ["src/lazy"] },
  _preload: { file: "assets/preload.js", imports: ["_shared"] },
  _shared: { file: "assets/shared.js" },
  "src/lazy": { file: "assets/lazy.js", imports: ["_shared"] },
};

test("reconciles distinct HTML roots plus static dependencies and every regular dist file", async () => {
  const dist = mkdtempSync(join(tmpdir(), "arise-baseline-fixture-"));
  const html = `<script>document.documentElement.dataset.theme = "light";</script>
    <script type="module" src="/assets/main.js"></script>
    <link rel="modulepreload" href="./assets/preload.js?cache=1">
    <link rel="stylesheet" href="/assets/main.css">`;
  try {
    mkdirSync(join(dist, "assets"));
    mkdirSync(join(dist, ".vite"));
    const contents = {
      "index.html": html,
      "assets/main.js": "a",
      "assets/preload.js": "bb",
      "assets/shared.js": "ccc",
      "assets/lazy.js": "dddd",
      "assets/main.css": "p{}",
      "mark.svg": "<svg/>",
      ".vite/manifest.json": JSON.stringify(manifest),
    };
    await Promise.all(Object.entries(contents).map(([file, text]) => Bun.write(join(dist, file), text)));
    const result = await measure(dist, manifest);
    expect(result.roots).toEqual({ scripts: ["assets/main.js"], modulepreloads: ["assets/preload.js"] });
    expect(result.initial).toEqual({
      files: ["assets/main.js", "assets/preload.js", "assets/shared.js"],
      totals: { files: 3, raw: 6, gzip: 66 },
    });
    expect(result.dist.files.map(({ file, raw, gzip }) => [file, raw, gzip])).toEqual([
      ["assets/lazy.js", 4, 24],
      ["assets/main.css", 3, 23],
      ["assets/main.js", 1, 21],
      ["assets/preload.js", 2, 22],
      ["assets/shared.js", 3, 23],
      ["index.html", html.length, gzipSync(html, { level: 9 }).byteLength],
      ["mark.svg", 6, 26],
    ]);
    expect(result.dist.totals).toEqual({ files: 7, raw: 19 + html.length, gzip: 139 + gzipSync(html, { level: 9 }).byteLength });
    await expect(measure(dist, { ...manifest, _shared: { file: "missing.js" } })).rejects.toThrow("Missing initial file: missing.js");
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("recognizes only local executable HTML script and modulepreload references", async () => {
  const result = await htmlRoots(`<script type="application/json" src="/ignore.json"></script>
    <script nomodule src="./fallback.js"></script>
    <script type="text/javascript; charset=utf-8" src="./legacy.js#fragment"></script>
    <script src="//external.test/skip.js"></script>
    <script src="https://external.test/skip.js"></script>
    <link rel="preload" href="./skip.js">
    <link rel="MODULEPRELOAD" href="/nested/with%20space.js">
    <link rel="modulepreload" href="nested/with%20space.js?x=1">`);
  expect(result).toEqual({ scripts: ["legacy.js"], modulepreloads: ["nested/with space.js"] });
});
