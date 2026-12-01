import { describe, expect, test } from "bun:test";
import { mergeOpenCodeServer } from "./agent-opencode-json.js";

const server = { type: "local", command: ["/opt/arise binary", "mcp", "serve"], environment: {} };

describe("OpenCode lossless config insertion", () => {
  test.each([
    "{}",
    '{ "$schema": "https://opencode.ai/config.json" }',
    '{ /* keep */ "mcp": { "timeout": {"startup": 100}, }, "providers": {} }',
    '{ "mcp": { "servers": { "other": {"type":"remote","url":"https://example.test"}, } } }',
    '{ // heading\n "mcp": { "servers": { /* empty */ } }, "skills": ["one",], }',
  ])("inserts without rewriting original bytes: %s", (text) => {
    const result = mergeOpenCodeServer(text, server);
    expect(result.changed).toBe(true);
    expect(result.content).toContain('"/opt/arise binary"');
    const prefix = result.content.indexOf('\n  "');
    expect(prefix).toBeGreaterThanOrEqual(0);
    expect(mergeOpenCodeServer(result.content, server)).toEqual({ content: result.content, changed: false });
    expect(result.content.length).toBeGreaterThan(text.length);
  });

  test("preserves unrelated settings, comments, and unusual formatting exactly", () => {
    const prefix = '{\r\n  "providers": {"private": {"key": "fixture"}},\r\n  "mcp": {"timeout": {"startup": 50}, "servers": {';
    const suffix = ' /* trailing */}},\r\n "skills": ["a"], "unknown": -1.5e+2\r\n}';
    const result = mergeOpenCodeServer(prefix + suffix, server);
    expect(result.content.startsWith(prefix)).toBe(true);
    expect(result.content.endsWith('}},\r\n "skills": ["a"], "unknown": -1.5e+2\r\n}')).toBe(true);
    expect(result.content).toContain(" /* trailing */");
    expect(result.content).toContain('"key": "fixture"');
  });

  test("recognizes existing equivalent entry without mutation or loss of comments", () => {
    const text =
      '{ "mcp":{"servers":{"arise": {"environment": {/* kept */}, "command":["/opt/arise binary","mcp","serve"],"type":"local"}}}}';
    expect(mergeOpenCodeServer(text, server)).toEqual({ content: text, changed: false });
  });

  test.each([
    "",
    "[]",
    '{"mcp":false}',
    '{"mcp":{"arise":{"type":"local","command":["old"]}}}',
    '{"mcp":{"unknown":true}}',
    '{"mcp":{"servers":[]}}',
    '{"mcp":{"servers":{"arise":{"type":"remote"}}}}',
    '{"mcp":{}, "m\\u0063p":{}}',
    '{"a": 1 "b": 2}',
    '{"a": 01}',
    '{"a": "bad\\q"}',
    '{"a": true, ,}',
    '{"a": [1 2]}',
    '{"a": [1,}',
    '{"a": {"x": 1, "x": 2}}',
    "{ /* unterminated",
    "{} trailing",
    '{"a":"\n"}',
    '{"a": undefined}',
    '{\u00a0"a": 1}',
  ])("refuses ambiguous or unsupported input: %s", (text) => {
    expect(() => mergeOpenCodeServer(text, server)).toThrow();
  });

  test("bounds bytes and nesting and accepts strings containing comment markers", () => {
    expect(() => mergeOpenCodeServer(" ".repeat(1_048_577), server)).toThrow("size");
    expect(() => mergeOpenCodeServer(`{"a":${"[".repeat(66)}0${"]".repeat(66)}}`, server)).toThrow("nesting");
    expect(mergeOpenCodeServer('{"a":"/* // \\" \\\\ \\u0061"}', server).changed).toBe(true);
    expect(mergeOpenCodeServer('{"a":null,"b":false,"c":true,"d":[-1,2.5e2]}', server).changed).toBe(true);
  });

  test("does not reflect malformed private configuration string contents in errors", () => {
    try {
      mergeOpenCodeServer('{"providers":{"private":{"key":"unrelated-private-fixture\n"}}}', server);
      throw new Error("Expected malformed JSON to fail");
    } catch (error) {
      expect(String(error)).toContain("Invalid configuration string");
      expect(String(error)).not.toContain("unrelated-private-fixture");
    }
  });
});
