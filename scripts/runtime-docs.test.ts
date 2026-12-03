import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

const documents = [
  "README.md",
  "CONTRIBUTING.md",
  "docs/agent-setup.md",
  "docs/refactor/progress.md",
  "docs/production-readiness.md",
  "docs/release-1.1.0-handoff.md",
];

for (const document of documents) {
  test(`${document} avoids hardcoded OpenCode versions in runtime guidance`, async () => {
    const markdown = await readFile(new URL(`../${document}`, import.meta.url), "utf8");
    expect(markdown.match(/OpenCode\s+(?:\*\*)?v?\d+\.\d+\.\d+/)).toBeNull();
    expect(markdown.match(/(?:--client-version|runtime reporting)\s+v?\d+\.\d+\.\d+/)).toBeNull();
  });
}
