import { describe, expect, it } from "bun:test";
import { ConfigError, messageOf, stepError } from "./errors.js";

describe("errors", () => {
  it("keeps the message of a config error", () => {
    const e = new ConfigError("missing branch");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ConfigError");
    expect(messageOf(e)).toBe("missing branch");
  });

  it("stringifies anything that is not an Error", () => {
    expect(messageOf("plain")).toBe("plain");
    expect(messageOf(42)).toBe("42");
  });

  it("builds typed step errors", () => {
    expect(stepError("quota", "no credit")).toEqual({ kind: "quota", message: "no credit" });
  });
});
