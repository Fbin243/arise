import { expect, test } from "bun:test";
import { normalizePipeline, normalizeStep } from "./normalize-pipeline.js";

test("folds kind+flat fields into uses+with and onlyOnLoop into when", () => {
  const folded = normalizeStep({ id: "s", kind: "notify", text: "hi" });
  expect(folded.step).toMatchObject({ uses: "channel.send", with: { text: "hi" } });
  const out = normalizePipeline({
    steps: [
      { id: "fix", kind: "notify", with: { onlyOnLoop: true, text: "x" } },
      { id: "done", kind: "notify", needs: ["fix"], with: { text: "y" } },
    ],
  });
  expect(JSON.stringify(out.raw)).not.toContain("onlyOnLoop");
  expect((out.raw["steps"] as { when?: string }[])[0]?.when).toContain("input.given == true");
});
