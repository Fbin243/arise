import { describe, expect, it } from "bun:test";
import { type ErrorClass, classifyError } from "./classify.js";

describe("classifyError", () => {
  const cases: [string, ErrorClass][] = [
    ["socket hang up", "transient"],
    ["fetch failed", "transient"],
    ["upstream request timed out", "transient"],
    ["status 502 bad gateway", "transient"],
    ["service temporarily unavailable, try again later", "transient"],
    ["stream ended unexpectedly", "transient"],
    ["usage limit reached", "quota"],
    ["payment required", "quota"],
    ["expired token", "quota"],
    ["authentication failed", "quota"],
    ["HTTP 401 error", "quota"],
    ["maximum context length is 200000 tokens", "permanent"],
    ["too many tokens in the prompt", "permanent"],
    ["syntax error in generated file", "permanent"],
    ["", "permanent"],
  ];

  it.each(cases)("classifies %p as %s", (text, expected) => {
    expect(classifyError(text)).toBe(expected);
  });

  it("lets a permanent signature win over transient words", () => {
    expect(classifyError("request timed out: prompt is too long")).toBe("permanent");
  });

  it("lets a quota signature win over transient words", () => {
    expect(classifyError("429 rate limit: you exceeded your current quota")).toBe("quota");
  });
});
