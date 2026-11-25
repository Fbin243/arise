import { describe, expect, it } from "bun:test";
import { TARGETS, hostTarget, outfileFor, parseTargets } from "./binary-targets.ts";

describe("binary targets", () => {
  it("maps the host platform to a bun target", () => {
    expect(hostTarget("darwin", "arm64")).toBe("bun-darwin-arm64");
    expect(hostTarget("linux", "x64")).toBe("bun-linux-x64");
    expect(() => hostTarget("win32", "x64")).toThrow("unsupported platform win32-x64");
  });

  it("builds every target by default", () => {
    expect(parseTargets([])).toEqual([...TARGETS]);
  });

  it("selects the host or named targets", () => {
    expect(parseTargets(["--host"], "bun-linux-x64")).toEqual(["bun-linux-x64"]);
    expect(parseTargets(["--target=linux-arm64", "--target=bun-darwin-x64"])).toEqual(["bun-linux-arm64", "bun-darwin-x64"]);
    expect(() => parseTargets(["--target=freebsd-x64"])).toThrow("unknown target freebsd-x64");
  });

  it("names the output after the os and architecture", () => {
    expect(outfileFor("bun-linux-arm64")).toBe("dist/arise-linux-arm64");
    expect(outfileFor("bun-darwin-x64", "out")).toBe("out/arise-darwin-x64");
  });
});
