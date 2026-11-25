import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";

const root = new URL("..", import.meta.url).pathname;

const LAZY: Record<string, string[]> = {
  "packages/server/src/infra/otlp.ts": [
    "@opentelemetry/context-async-hooks",
    "@opentelemetry/exporter-trace-otlp-http",
    "@opentelemetry/resources",
    "@opentelemetry/sdk-trace",
  ],
  "packages/adapters/src/runtime-llm.ts": ["ai"],
  "packages/adapters/src/llm-model.ts": ["@ai-sdk/openai"],
};

function staticValueImports(source: string): string[] {
  return [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)].map((match) => match[1] ?? "");
}

describe("lazy imports", () => {
  for (const [file, modules] of Object.entries(LAZY)) {
    it(`${file} loads ${modules.join(", ")} only on demand`, () => {
      const source = readFileSync(`${root}${file}`, "utf8");
      const eager = staticValueImports(source);
      for (const name of modules) {
        expect(eager).not.toContain(name);
        expect(source).toContain(`import("${name}")`);
      }
    });
  }

  it("detects eager value imports but ignores type imports", () => {
    expect(staticValueImports('import { a } from "x";\nimport type { b } from "y";\nimport { type c, d } from "z";')).toEqual(["x", "z"]);
  });
});
