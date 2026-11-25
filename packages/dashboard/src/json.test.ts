import { describe, expect, it } from "bun:test";
import {
  asNumber,
  asRecord,
  asString,
  asStringMap,
  asStrings,
  getPath,
  isRecord,
  listToText,
  mapToText,
  parseJson,
  setPath,
  textToList,
  textToMap,
  unsetPath,
} from "./json";

describe("json narrowing", () => {
  it("recognises plain objects only", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("x")).toBe(false);
  });

  it("falls back for values of the wrong type", () => {
    expect(asRecord(3)).toEqual({});
    expect(asRecord({ a: 1 })).toEqual({ a: 1 });
    expect(asString(4)).toBe("");
    expect(asString(4, "none")).toBe("none");
    expect(asString("ok")).toBe("ok");
    expect(asNumber("5", 2)).toBe(2);
    expect(asNumber(Number.NaN, 7)).toBe(7);
    expect(asNumber(Number.POSITIVE_INFINITY)).toBe(0);
    expect(asNumber(9)).toBe(9);
  });

  it("keeps only string entries of lists and maps", () => {
    expect(asStrings(["a", 1, "b", null])).toEqual(["a", "b"]);
    expect(asStrings("a")).toEqual([]);
    expect(asStringMap({ a: "x", b: 2, c: "z" })).toEqual({ a: "x", c: "z" });
    expect(asStringMap(null)).toEqual({});
  });
});

describe("json paths", () => {
  const doc = { a: { b: { c: 1 } }, list: [1] };

  it("reads nested values and stops at non-objects", () => {
    expect(getPath(doc, "a.b.c")).toBe(1);
    expect(getPath(doc, "a.x.c")).toBeUndefined();
    expect(getPath(doc, "list.0")).toBeUndefined();
  });

  it("sets nested values without mutating the input", () => {
    const next = setPath(doc, "a.b.d", 2);
    expect(getPath(next, "a.b.d")).toBe(2);
    expect(getPath(next, "a.b.c")).toBe(1);
    expect(getPath(doc, "a.b.d")).toBeUndefined();
    expect(setPath({}, "x.y", true)).toEqual({ x: { y: true } });
    expect(setPath({ k: 1 }, "k", 2)).toEqual({ k: 2 });
  });

  it("unsets a key and prunes parents left empty", () => {
    expect(unsetPath({ a: 1, b: 2 }, "a")).toEqual({ b: 2 });
    expect(unsetPath({ a: { b: 1, c: 2 } }, "a.b")).toEqual({ a: { c: 2 } });
    expect(unsetPath({ a: { b: { c: 1 } }, z: 0 }, "a.b.c")).toEqual({ z: 0 });
    expect(unsetPath({ a: 1 }, "missing.deep")).toEqual({ a: 1 });
  });
});

describe("json text helpers", () => {
  it("parses valid and invalid JSON", () => {
    expect(parseJson('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    const bad = parseJson("{nope");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.length).toBeGreaterThan(0);
  });

  it("converts lists to and from text", () => {
    expect(listToText(["a", "b"])).toBe("a, b");
    expect(textToList("a, b\n c ,, \n")).toEqual(["a", "b", "c"]);
    expect(textToList("")).toEqual([]);
  });

  it("converts maps to and from text", () => {
    expect(mapToText({ A: "1", B: "two" })).toBe("A=1\nB=two");
    expect(textToMap("A=1\n B = two = three \nnoequals\n=empty\n =x")).toEqual({ A: "1", B: "two = three" });
  });
});
