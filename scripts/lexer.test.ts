import { describe, expect, it } from "bun:test";
import { findComments, lineAt, matchingParen } from "./lexer.js";

describe("findComments", () => {
  it("finds line and block comments with their lines", () => {
    const found = findComments("const a = 1; // one\n/* two\nthree */\nconst b = 2;");
    expect(found.map((c) => [c.line, c.text])).toEqual([
      [1, "// one"],
      [2, "/* two\nthree */"],
    ]);
  });

  it("ignores comment markers inside strings, templates and regexes", () => {
    const src = ['const a = "// no"; const b = `x ', "$", '{"/* no */"} // no`; const c = /\\/\\//g; const d = a / 2;'].join("");
    expect(findComments(src)).toEqual([]);
  });

  it("skips a shebang line", () => {
    expect(findComments("#!/usr/bin/env bun\nconst a = 1;")).toEqual([]);
  });
});

describe("matchingParen", () => {
  it("returns the index of the matching close paren", () => {
    const src = ['f(a, g(")"), `)', "$", "{h(1)}`)"].join("");
    expect(matchingParen(src, 1)).toBe(src.length - 1);
  });

  it("returns -1 when the call never closes", () => {
    expect(matchingParen("f(a, (b)", 1)).toBe(-1);
  });
});

describe("lineAt", () => {
  it("counts lines from one", () => {
    expect(lineAt("a\nb\nc", 0)).toBe(1);
    expect(lineAt("a\nb\nc", 4)).toBe(3);
  });
});
