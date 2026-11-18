import { describe, expect, it } from "bun:test";
import { flagValues, parseEnvFlags } from "./script-command.js";

describe("script test flags", () => {
  it("collects one, many or no --arg values in order", () => {
    expect(flagValues(undefined)).toEqual([]);
    expect(flagValues("a")).toEqual(["a"]);
    expect(flagValues(["a", "b", "a"])).toEqual(["a", "b", "a"]);
  });

  it("parses repeated --env KEY=VALUE and keeps '=' inside values", () => {
    expect(parseEnvFlags([])).toEqual({});
    expect(parseEnvFlags(["A=1", "URL=https://x.test/?q=1", "EMPTY="])).toEqual({ A: "1", URL: "https://x.test/?q=1", EMPTY: "" });
  });

  it("rejects an --env without a key or an equals sign", () => {
    expect(() => parseEnvFlags(["NOPE"])).toThrow('--env expects KEY=VALUE, got "NOPE"');
    expect(() => parseEnvFlags(["=x"])).toThrow("--env expects KEY=VALUE");
  });
});
