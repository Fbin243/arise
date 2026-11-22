import { describe, expect, test } from "bun:test";
import { parseSpec, refOf, specText, withRef } from "./spec.js";

describe("pack sources", () => {
  test("parses github sources with a subdirectory and a ref", () => {
    const spec = parseSpec("github:acme/packs/triage/v2@v1.4.0", "/work");
    expect(spec).toEqual({ kind: "github", owner: "acme", repo: "packs", subdir: "triage/v2", ref: "v1.4.0" });
    expect(specText(spec)).toBe("github:acme/packs/triage/v2@v1.4.0");
    expect(specText(parseSpec("github:acme/packs", "/work"))).toBe("github:acme/packs");
    expect(refOf(spec)).toBe("v1.4.0");
    expect(specText(withRef(spec, undefined))).toBe("github:acme/packs/triage/v2");
  });

  test("parses git urls with a ref and a fragment subdirectory", () => {
    const spec = parseSpec("git+https://git.example.com/o/r.git@main#pack", "/w");
    expect(spec).toEqual({ kind: "git", url: "https://git.example.com/o/r.git", subdir: "pack", ref: "main" });
    expect(specText(spec)).toBe("git+https://git.example.com/o/r.git@main#pack");
    expect(parseSpec("git+ssh://git@host.example/o/r.git", "/w")).toMatchObject({ kind: "git", ref: undefined });
    expect(parseSpec("git+file:///tmp/x/repo@v1", "/w")).toMatchObject({ url: "file:///tmp/x/repo", ref: "v1" });
  });

  test("parses tarball urls and local paths", () => {
    expect(parseSpec("https://example.com/p.tgz#sub", "/w")).toEqual({ kind: "tarball", url: "https://example.com/p.tgz", subdir: "sub" });
    expect(specText(parseSpec("https://example.com/p.tgz", "/w"))).toBe("https://example.com/p.tgz");
    expect(parseSpec("./packs/a", "/work")).toEqual({ kind: "local", path: "/work/packs/a" });
    expect(parseSpec("file:/abs/dir", "/work")).toEqual({ kind: "local", path: "/abs/dir" });
    expect(withRef(parseSpec("/abs", "/w"), "x")).toEqual({ kind: "local", path: "/abs" });
    expect(refOf(parseSpec("/abs", "/w"))).toBeUndefined();
  });

  test.each([
    ["an option-looking source", "--upload-pack=evil"],
    ["a source with whitespace", "github:a/b c"],
    ["an empty source", " "],
    ["a bad github owner", "github:-evil/repo"],
    ["a traversing subdirectory", "github:a/b/../c"],
    ["a ref starting with a dash", "github:a/b@-x"],
    ["a ref with parent segments", "github:a/b@a..b"],
    ["an ext transport", "git+ext::sh -c evil"],
    ["a plain http git url", "git+http://host/o/r.git"],
    ["a bad tarball url", "https://"],
  ])("rejects %s", (_label, text) => {
    expect(() => parseSpec(text, "/w")).toThrow();
  });
});
