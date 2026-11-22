import { describe, expect, it } from "bun:test";
import { parseBiome, parseTsc } from "./external-metrics.js";

describe("parseBiome", () => {
  it("keeps known categories in package sources only", () => {
    const json = JSON.stringify({
      diagnostics: [
        { category: "lint/suspicious/useAwait", location: { path: "packages/core/src/a.ts", start: { line: 4 } } },
        { category: "lint/suspicious/useAwait", location: { path: "packages/core/src/a.test.ts", start: { line: 4 } } },
        { category: "lint/style/noProcessEnv", location: { path: "scripts/x.ts", start: { line: 1 } } },
        { category: "lint/style/other", location: { path: "packages/core/src/a.ts", start: { line: 1 } } },
      ],
    });
    const out = parseBiome(json);
    expect(out["use-await"]).toEqual([{ pkg: "core", file: "packages/core/src/a.ts", line: 4 }]);
    expect(out["no-process-env"]).toEqual([]);
  });

  it("tolerates unexpected output", () => {
    expect(parseBiome("{}")["use-await"]).toEqual([]);
  });
});

describe("parseTsc", () => {
  it("collects TS4111 errors and dedupes by position", () => {
    const root = new URL("..", import.meta.url).pathname;
    const dir = `${root}packages/server`;
    const output = [
      "src/a.ts(3,5): error TS4111: Property 'x' comes from an index signature.",
      "src/a.ts(3,5): error TS4111: Property 'x' comes from an index signature.",
      "src/a.test.ts(1,1): error TS4111: Property 'x' comes from an index signature.",
      "src/b.ts(1,1): error TS2322: nope",
    ].join("\n");
    const found = parseTsc(output, dir);
    expect([...found.values()]).toEqual([{ pkg: "server", file: "packages/server/src/a.ts", line: 3 }]);
  });
});
