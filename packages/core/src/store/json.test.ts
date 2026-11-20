import { expect, test } from "bun:test";
import { numberOr, parseJson, recordFromText, recordOf, stringsFromText } from "./json.js";

test("parses json leniently", () => {
  expect(parseJson('{"a":1}')).toEqual({ a: 1 });
  expect(parseJson("nope")).toBeNull();
  expect(recordOf({ a: 1 })).toEqual({ a: 1 });
  expect(recordOf([1])).toEqual({});
  expect(recordOf(null)).toEqual({});
  expect(recordFromText('{"a":1}')).toEqual({ a: 1 });
  expect(recordFromText(null)).toEqual({});
  expect(stringsFromText(null)).toBeNull();
  expect(stringsFromText('["a",1,"b"]')).toEqual(["a", "b"]);
  expect(stringsFromText('{"a":1}')).toBeNull();
  expect(numberOr(3, 1)).toBe(3);
  expect(numberOr(Number.NaN, 1)).toBe(1);
  expect(numberOr("x", 2)).toBe(2);
});
