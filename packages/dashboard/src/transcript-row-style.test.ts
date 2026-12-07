import { expect, test } from "bun:test";
import { transcriptRowStyle } from "./ui";

test.each([
  ["tool", "text-ok", "text-ok"],
  ["skill", "text-accent", "text-accent"],
  ["mcp", "text-warn", "text-warn"],
  ["agent", "text-fg", "text-fg"],
  ["reasoning", "text-muted", "text-muted"],
  ["text", "text-dim", "text-fg"],
  ["prompt", "text-prompt", "text-prompt"],
  ["job", "text-accent", "text-accent"],
  ["error", "text-dim", "text-fg"],
] as const)("%s presentation overrides both tones only when explicitly failed", (kind, labelTone, titleTone) => {
  const regular = transcriptRowStyle(kind, false);
  expect(regular.badge.split(" ")).toContain(labelTone);
  expect(regular.title).toBe(titleTone);
  const failed = transcriptRowStyle(kind, true);
  expect(failed.badge.split(" ").filter((part) => part.startsWith("text-") && part !== "text-3xs" && part !== "text-center")).toEqual(["text-bad"]);
  expect(failed.title).toBe("text-bad");
});

test("only the prompt gets the prompt badge color and border", () => {
  expect(transcriptRowStyle("prompt", false).badge.split(" ")).toContain("border-prompt/60");
  for (const kind of ["tool", "skill", "mcp", "agent", "reasoning", "text", "job", "error"] as const) {
    expect(transcriptRowStyle(kind, false).badge.split(" ")).not.toContain("text-prompt");
  }
});
