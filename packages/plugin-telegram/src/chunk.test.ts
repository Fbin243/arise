import { describe, expect, it } from "bun:test";
import { chunkText } from "./chunk.js";

describe("chunkText", () => {
  it("keeps short text whole", () => {
    expect(chunkText("a\nb", 100)).toEqual(["a\nb"]);
  });

  it("splits long text without losing content or exceeding the size", () => {
    const text = Array.from({ length: 200 }, (_, i) => `line ${String(i)}`).join("\n");
    const chunks = chunkText(text, 200);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 200)).toBe(true);
    expect(chunks.join("\n")).toBe(text);
  });

  it("closes and reopens code fences across chunks", () => {
    const text = ["```", ...Array.from({ length: 60 }, (_, i) => `code ${String(i)}`), "```"].join("\n");
    const chunks = chunkText(text, 150);
    expect(chunks.every((c) => (c.match(/```/g) ?? []).length % 2 === 0)).toBe(true);
  });

  it("splits a single oversized line", () => {
    expect(chunkText("x".repeat(500), 100).every((c) => c.length <= 100)).toBe(true);
  });
});
