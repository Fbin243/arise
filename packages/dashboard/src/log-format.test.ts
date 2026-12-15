import { describe, expect, it } from "bun:test";
import { blockKey, codeBlock, diffBlock, jsonBlock, languageOfPath, shellBlock, textFormat, toolBlocks, toolInputBlocks, toolOutputBlocks, yamlBlock } from "./log-format";

describe("log format", () => {
  it("maps file paths to highlight languages", () => {
    expect(languageOfPath("src/app.tsx")).toBe("typescript");
    expect(languageOfPath("/srv/main.go")).toBe("go");
    expect(languageOfPath("C:\\work\\Build.Java")).toBe("java");
    expect(languageOfPath("Makefile")).toBe("makefile");
    expect(languageOfPath("Dockerfile")).toBe("bash");
    expect(languageOfPath("notes")).toBeUndefined();
    expect(languageOfPath("data.unknown")).toBeUndefined();
  });

  it("shows a shell command as a shell block and keeps the other arguments as json", () => {
    const blocks = toolInputBlocks("bash", JSON.stringify({ command: "git status", description: "Show status" }));
    expect(blocks).toEqual([
      { kind: "json", language: "json", label: "", text: '{\n  "description": "Show status"\n}' },
      { kind: "shell", language: "bash", label: "command", text: "git status" },
    ]);
  });

  it("lifts multi-line file content into a code block in the file's language", () => {
    const blocks = toolInputBlocks("write", JSON.stringify({ filePath: "src/a.ts", content: "const a = 1;\nexport { a };" }));
    expect(blocks.map((block) => [block.kind, block.language, block.label])).toEqual([["json", "json", ""], ["code", "typescript", "content"]]);
    expect(blocks[1]?.text).toBe("const a = 1;\nexport { a };");
  });

  it("formats patches as diffs and unknown multi-line values as text", () => {
    expect(toolInputBlocks("apply_patch", JSON.stringify({ patchText: "*** Begin Patch\n+a\n*** End Patch" }))[0]?.kind).toBe("diff");
    expect(toolInputBlocks("edit", JSON.stringify({ filePath: "notes", newString: "one\ntwo" }))).toEqual([
      { kind: "json", language: "json", label: "", text: '{\n  "filePath": "notes"\n}' },
      { kind: "text", language: "plaintext", label: "newString", text: "one\ntwo" },
    ]);
  });

  it("shows an edit as one diff of removed and added lines", () => {
    const input = JSON.stringify({ filePath: "a.ts", oldString: "one\ntwo", newString: "one\nthree\nfour" });
    expect(toolInputBlocks("edit", input)).toEqual([
      { kind: "json", language: "json", label: "", text: '{\n  "filePath": "a.ts"\n}' },
      { kind: "diff", language: "diff", label: "diff", text: "-one\n-two\n+one\n+three\n+four" },
    ]);
    const single = toolInputBlocks("edit", JSON.stringify({ old_string: "a", new_string: "" }));
    expect(single).toEqual([{ kind: "diff", language: "diff", label: "diff", text: "-a" }]);
  });

  it("pretty prints json arguments and json output", () => {
    expect(toolInputBlocks("grep", '{"pattern":"x","limit":3}')).toEqual([{ kind: "json", language: "json", label: "", text: '{\n  "pattern": "x",\n  "limit": 3\n}' }]);
    expect(toolInputBlocks("grep", "[1,2]")[0]?.text).toBe("[\n  1,\n  2\n]");
    expect(toolOutputBlocks("fetch", "", ' {"ok":true} ')).toEqual([{ kind: "json", language: "json", label: "", text: '{\n  "ok": true\n}' }]);
  });

  it("keeps plain and broken input as written", () => {
    expect(toolInputBlocks("read", "\n file ")).toEqual([{ kind: "text", language: "plaintext", label: "", text: "\n file " }]);
    expect(toolInputBlocks("read", '{"cut')).toEqual([{ kind: "text", language: "plaintext", label: "", text: '{"cut' }]);
    expect(toolInputBlocks("bash", "ls -la")).toEqual([{ kind: "shell", language: "bash", label: "", text: "ls -la" }]);
    expect(toolInputBlocks("read", " ")).toEqual([]);
    expect(toolOutputBlocks("read", "", "  ")).toEqual([]);
  });

  it("formats output by tool and content", () => {
    expect(toolOutputBlocks("bash", "{}", "total 0\nfile")).toEqual([{ kind: "text", language: "plaintext", label: "", text: "total 0\nfile" }]);
    expect(toolOutputBlocks("read", '{"filePath":"main.py"}', "print(1)")).toEqual([{ kind: "code", language: "python", label: "", text: "print(1)" }]);
    expect(toolOutputBlocks("grep", '{"path":"main.py"}', "main.py:1")[0]?.kind).toBe("text");
    expect(toolOutputBlocks("edit", "{}", "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b")[0]?.kind).toBe("diff");
  });

  it("caches blocks per entry and keys a single block by its field", () => {
    const entry = { name: "bash", input: '{"command":"ls"}', output: "a" };
    expect(toolBlocks(entry)).toBe(toolBlocks(entry));
    expect(toolBlocks(entry).input.map((block) => block.kind)).toEqual(["shell"]);
    expect(blockKey("0:input", [{ kind: "text", language: "plaintext", label: "", text: "a" }], 0)).toBe("0:input");
    const two = toolInputBlocks("bash", '{"command":"ls","workdir":"/tmp"}');
    expect(blockKey("0:input", two, 1)).toBe("0:input:1");
  });

  it("formats free text by what it contains and caches the result", () => {
    const json = textFormat('{"a":[1,2]}');
    expect(json).toEqual({ kind: "json", language: "json", label: "", text: '{\n  "a": [\n    1,\n    2\n  ]\n}' });
    expect(textFormat('{"a":[1,2]}')).toBe(json);
    expect(textFormat("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b").kind).toBe("diff");
    expect(textFormat("{not json").kind).toBe("text");
    expect(textFormat("plain words")).toEqual({ kind: "text", language: "plaintext", label: "", text: "plain words" });
  });

  it("builds yaml, shell, diff, json and code blocks", () => {
    expect(yamlBlock({ run: "echo", with: { a: 1 } })).toEqual({ kind: "code", language: "yaml", label: "", text: "run: echo\nwith:\n  a: 1" });
    expect(shellBlock("ls -la", "cmd")).toEqual({ kind: "shell", language: "bash", label: "cmd", text: "ls -la" });
    expect(diffBlock("+a").kind).toBe("diff");
    expect(jsonBlock({ ok: true }).text).toBe('{\n  "ok": true\n}');
    expect(codeBlock("# Title", "markdown")).toEqual({ kind: "code", language: "markdown", label: "", text: "# Title" });
  });
});
