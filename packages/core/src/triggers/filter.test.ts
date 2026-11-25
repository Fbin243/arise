import { expect, test } from "bun:test";
import { applyScriptFilter } from "./filter.js";

test("script filters retain trigger semantics for all protocol outputs", () => {
  const event = { id: "e", name: "custom.x", source: "test", key: null, createdAt: 1, payload: { n: 1 } };
  expect(applyScriptFilter({ kind: "silent" }, event)).toBeUndefined();
  expect(applyScriptFilter({ kind: "json", value: { ignore: true } }, event)).toBeUndefined();
  expect(() => applyScriptFilter({ kind: "failed", detail: "bad" }, event)).toThrow("bad");
  expect(applyScriptFilter({ kind: "text", text: "new" }, event)).toEqual({ ...event, payload: { text: "new" } });
  expect(applyScriptFilter({ kind: "json", value: { n: 2 } }, event)).toEqual({ ...event, payload: { n: 2 } });
  expect(applyScriptFilter({ kind: "json", value: { payload: { n: 3 } } }, event)).toEqual({ ...event, payload: { n: 3 } });
  expect(applyScriptFilter({ kind: "json", value: { payload: null } }, event)).toEqual({ ...event, payload: {} });
  expect(event.payload).toEqual({ n: 1 });
});
