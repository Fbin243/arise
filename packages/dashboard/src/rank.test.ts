import { describe, expect, it } from "bun:test";
import { rankOf } from "./rank";

describe("rankOf", () => {
  it("ranks model tiers", () => {
    expect(rankOf("anthropic/claude-opus-4")).toBe("S");
    expect(rankOf("openai/gpt-5")).toBe("S");
    expect(rankOf("anthropic/claude-sonnet-4")).toBe("A");
    expect(rankOf("anthropic/claude-haiku-4")).toBe("B");
    expect(rankOf("openai/gpt-5-mini")).toBe("B");
    expect(rankOf("openai/gpt-5-nano")).toBe("C");
  });

  it("returns null for unknown or empty models", () => {
    expect(rankOf("provider/model")).toBeNull();
    expect(rankOf("")).toBeNull();
    expect(rankOf(null)).toBeNull();
  });
});
