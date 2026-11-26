import { describe, expect, it } from "bun:test";
import { findRustComments } from "./rust-lexer.js";

const texts = (src: string): string[] => findRustComments(src).map((c) => c.text);

describe("findRustComments", () => {
  it("finds line, doc and inner doc comments with their lines", () => {
    const found = findRustComments("fn a() {} // one\n/// two\n//! three\nfn b() {}");
    expect(found.map((c) => [c.line, c.text])).toEqual([
      [1, "// one"],
      [2, "/// two"],
      [3, "//! three"],
    ]);
  });

  it("finds block comments and nests them", () => {
    expect(texts("a /* x /* y */ z */ b /** doc */ c")).toEqual(["/* x /* y */ z */", "/** doc */"]);
  });

  it("reports an unterminated block comment up to the end", () => {
    expect(texts("a /* never closed")).toEqual(["/* never closed"]);
  });

  it("ignores markers inside strings with escapes", () => {
    expect(texts('let a = "// no \\" /* no */"; let b = 1; // yes')).toEqual(["// yes"]);
  });

  it("ignores markers inside raw and byte strings", () => {
    const src = ['let a = r#"// no "quoted" /* no */"#;', 'let b = br"// no";', 'let c = b"// no";', "let d = 1; // yes"].join("\n");
    expect(texts(src)).toEqual(["// yes"]);
  });

  it("treats an unterminated raw string as the rest of the file", () => {
    expect(texts('let a = r##"// no "# still')).toEqual([]);
  });

  it("does not take an identifier ending in r for a raw string", () => {
    expect(texts('let bar = 1; let s = "x"; // yes')).toEqual(["// yes"]);
    expect(texts("let r = 1; let ptr = 2; // yes")).toEqual(["// yes"]);
  });

  it("handles char literals, escapes and lifetimes", () => {
    const src = ["let a = '/'; let b = '\\''; let c = '\\u{1F600}'; let d = '😀';", "fn f<'a>(x: &'a str) -> &'a str { x } // yes"].join(
      "\n",
    );
    expect(texts(src)).toEqual(["// yes"]);
  });

  it("does not let a lifetime swallow a following comment marker", () => {
    expect(texts("struct S<'a> { x: &'a str } // yes")).toEqual(["// yes"]);
  });

  it("returns nothing for comment-free source", () => {
    expect(findRustComments('fn main() { println!("hi"); }')).toEqual([]);
  });

  it("copes with an unterminated string and char escape", () => {
    expect(texts('let a = "open // not a comment')).toEqual([]);
    expect(texts("let a = '\\")).toEqual([]);
  });
});
