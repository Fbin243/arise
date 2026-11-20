import { describe, expect, it } from "bun:test";
import { ConfigError } from "../fsm/errors.js";
import type { StepErrorKind } from "../fsm/types.js";
import { classifyStepError, toStepError } from "./classify.js";

describe("classifyStepError", () => {
  const cases: [string, StepErrorKind][] = [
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
    ["maximum context length is 200000 tokens", "fatal"],
    ["too many tokens in the prompt", "fatal"],
    ["syntax error in generated file", "fatal"],
    ["", "fatal"],
  ];

  it.each(cases)("classifies %p as %s", (text, expected) => {
    expect(classifyStepError(text)).toEqual({ kind: expected, message: text });
  });

  it("lets a permanent signature win over transient words", () => {
    expect(classifyStepError("request timed out: prompt is too long").kind).toBe("fatal");
  });

  it("lets a quota signature win over transient words", () => {
    expect(classifyStepError("429 rate limit: you exceeded your current quota").kind).toBe("quota");
  });
});

describe("toStepError", () => {
  it("maps a config error to config whatever its text says", () => {
    expect(toStepError(new ConfigError("fetch failed"))).toEqual({ kind: "config", message: "fetch failed" });
  });

  it("classifies other errors by their message", () => {
    expect(toStepError(new Error("ECONNRESET"))).toEqual({ kind: "transient", message: "ECONNRESET" });
    expect(toStepError("insufficient_quota")).toEqual({ kind: "quota", message: "insufficient_quota" });
    expect(toStepError(new Error("boom"))).toEqual({ kind: "fatal", message: "boom" });
  });
});
