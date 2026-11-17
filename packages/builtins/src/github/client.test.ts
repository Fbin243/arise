import { describe, expect, it } from "bun:test";
import { parseRemote } from "./client.js";

describe("github client", () => {
  it("parses github remotes", () => {
    expect(parseRemote("git@github.com:Fbin243/arise.git")).toEqual({ owner: "Fbin243", repo: "arise" });
    expect(parseRemote("https://github.com/Fbin243/arise")).toEqual({ owner: "Fbin243", repo: "arise" });
    expect(() => parseRemote("https://gitlab.com/a/b")).toThrow();
  });
});
