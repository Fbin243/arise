import { expect, test } from "bun:test";
import { lineComment } from "./LineComment";
import { watchDirectories } from "./workdir-live";

test("line comments preserve the selected side, line and context without markup interpretation", () => {
  const line = { kind: "del" as const, text: "<script>old</script>", old: 42, new: null };
  expect(lineComment("src/a b.ts", { line, side: "old" }, "  Fix this  ", "range-id")).toBe('Review comment on "src/a b.ts", old line 42, step range range-id:\n<script>old</script>\n\nFix this');
  expect(lineComment("a.ts", { line: { ...line, new: 8 }, side: "new" }, "keep")).toContain("new line 8");
});

test("watch subscriptions deduplicate visible parent directories and cap the registration count", () => {
  expect(watchDirectories(["a.ts", "src/a.ts", "src/b.ts"])).toEqual(["", "src"]);
  expect(watchDirectories(Array.from({ length: 10_000 }, (_, index) => `dir${String(index)}/file.ts`))).toHaveLength(64);
});
