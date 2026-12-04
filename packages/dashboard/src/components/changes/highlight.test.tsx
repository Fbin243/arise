import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DiffLine, FilePatch } from "../../workdir-api";
import { tokenize } from "../shiki-engine";
import { CodeText } from "../syntax-highlight";
import { diffDocuments, languageFor } from "./highlight";

function line(kind: DiffLine["kind"], text: string): DiffLine {
  return { kind, text, old: null, new: null };
}

describe("workdir Shiki highlighting", () => {
  it("preserves multiline grammar state and both theme colors", async () => {
    const tokens = await tokenize(["/* first\nsecond\n*/\nconst value = 1;"], "typescript");
    const middle = tokens[0]?.[1];
    expect(middle?.map((token) => token.content).join("")).toBe("second");
    expect(middle?.[0]?.variants["light"]?.color).toBe("#6E7781");
    expect(middle?.[0]?.variants["dark"]?.color).toBe("#8B949E");
    expect(tokens[0]?.[3]?.map((token) => token.content).join("")).toBe("const value = 1;");
  });

  it("loads aliases concurrently and falls back for unknown languages", async () => {
    const [first, second, unsupported] = await Promise.all([tokenize(["const a = 1;"], "ts"), tokenize(["const b = 2;"], "ts"), tokenize(["abc"], "__missing__")]);
    expect(first[0]?.[0]?.map((token) => token.content).join("")).toBe("const a = 1;");
    expect(second[0]?.[0]?.map((token) => token.content).join("")).toBe("const b = 2;");
    expect(unsupported).toEqual([]);
  });

  it("reuses completed tokenization and evicts least recently used blocks", async () => {
    const text = "const cached = 1;";
    const first = await tokenize([text], "ts");
    expect((await tokenize([text], "ts"))[0]).toBe(first[0]);
    await tokenize(Array.from({ length: 65 }, (_, index) => `const item${String(index)} = 0;`), "ts");
    expect((await tokenize([text], "ts"))[0]).not.toBe(first[0]);
    const recent = await tokenize([text], "ts");
    await tokenize(Array.from({ length: 62 }, (_, index) => `const next${String(index)} = 0;`), "ts");
    expect((await tokenize([text], "ts"))[0]).toBe(recent[0]);
    await tokenize(["const last = 0;"], "ts");
    expect((await tokenize([text], "ts"))[0]).toBe(recent[0]);
  });

  it("isolates old and new hunk grammar streams and skips metadata", () => {
    const lines = [line("context", "/*"), line("del", "old"), line("add", "new"), line("context", "*/"), line("meta", "\\ No newline at end of file")];
    const patch: FilePatch = {
      path: "a.ts", from: null, binary: false, truncated: false,
      hunks: [{ id: "one", header: "@@", oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines }],
    };
    expect(diffDocuments(patch).map((document) => document.map((item) => item.text))).toEqual([["/*", "old", "*/"], ["/*", "new", "*/"]]);
    expect(languageFor("a.ts", 5001)).toBe("plaintext");
    expect(languageFor("a.ts", 5000)).toBe("typescript");
    expect(languageFor("a.unknown", 1)).toBe("plaintext");
  });

  it("renders safe text with themed spans and plain text while loading", async () => {
    const text = "const html = '<script>&';";
    const tokens = await tokenize([text], "ts");
    const markup = renderToStaticMarkup(<CodeText text={text} tokens={tokens[0]?.[0]} />);
    expect(markup).toContain("--syntax-light:");
    expect(markup).toContain("--syntax-dark:");
    expect(markup).not.toContain("<script>");
    expect(renderToStaticMarkup(<CodeText text="<unsafe>" />)).toBe("&lt;unsafe&gt;");
  });
});
