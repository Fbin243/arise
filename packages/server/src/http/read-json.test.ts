import { expect, test } from "bun:test";
import { readJsonRecord } from "./read-json.js";

test("returns an object body and falls back to empty on invalid json", async () => {
  expect(await readJsonRecord(Promise.resolve({ a: 1 }))).toEqual({ a: 1 });
  expect(await readJsonRecord(Promise.resolve(["x"]))).toEqual({});
  expect(await readJsonRecord(Promise.resolve(null))).toEqual({});
  expect(await readJsonRecord(Promise.reject(new Error("bad json")))).toEqual({});
});
