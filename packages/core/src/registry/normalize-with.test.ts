import { expect, test } from "bun:test";
import { Unsupported } from "./normalize-support.js";
import { normalizeWith } from "./normalize-with.js";
import { parse } from "yaml";

test("rewrites payloadMap and rejects verdict and react", () => {
  const notes: string[] = [];
  expect(normalizeWith("event.emit", { payloadMap: { n: "payload.n" } }, "e", notes)["payload"]).toEqual({ n: "{{ payload.n }}" });
  expect(notes.join()).toContain("payloadMap");
  expect(() => normalizeWith("agent", { verdict: "APPROVE" }, "r", notes)).toThrow(Unsupported);
  expect(() => normalizeWith("wait", { react: [] }, "w", notes)).toThrow(Unsupported);
  const waitNotes: string[] = [];
  expect(normalizeWith("wait", { until: { event: "x", if: { a: 1 } } }, "w", waitNotes)["triggers"]).toMatchObject(
    parse("[{ match: { a: 1 }, then: { uses: wait.resolve, with: { outcome: success } } }]"),
  );
  expect(waitNotes.join()).toContain("match");
  expect(() => normalizeWith("wait", { until: { event: "custom.done" }, failOn: { event: "custom.failed", typo: true } }, "w", [])).toThrow(
    "cannot migrate failOn",
  );
  expect(() => normalizeWith("wait", { failOn: { event: "custom.failed" } }, "w", [])).toThrow("non-empty until");
  expect(() => normalizeWith("wait", { until: { event: "custom.done", match: { a: 1 }, if: "event.ok == true" } }, "w", [])).toThrow(
    "combined condition",
  );
});
