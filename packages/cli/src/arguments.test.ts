import { expect, test } from "bun:test";
import { normalizeArguments } from "./arguments.js";
import { requestInput } from "./request-input.js";

test("normalizes bare JSON flags without losing repeated inputs or terminators", () => {
  expect(normalizeArguments(["script", "test", "x", "--arg=a", "--arg=b", "--json", "--json"])).toEqual({
    args: ["script", "test", "x", "--arg=a", "--arg=b"],
    json: true,
    deprecated: false,
  });
  expect(normalizeArguments(["quest", "--", "--json"]).json).toBe(false);
  expect(() => normalizeArguments(["status", "--json=object"])).toThrow("boolean");
});

test("retains legacy pack JSON input and independent output mode", () => {
  expect(normalizeArguments(["pack", "config", "a/b", "--json", '{"a":1}', "--json"])).toEqual({
    args: ["pack", "config", "a/b", "--config-json", '{"a":1}'],
    json: true,
    deprecated: true,
  });
  expect(normalizeArguments(["pack", "config", "a/b", "--json", "--enable"])).toEqual({
    args: ["pack", "config", "a/b", "--enable"],
    json: true,
    deprecated: false,
  });
  expect(normalizeArguments(["pack", "config", "a/b", '--json={"a":1}']).deprecated).toBe(true);
  expect(normalizeArguments(["--json", "pack", "config", "a/b", "--enable"]).json).toBe(true);
  expect(normalizeArguments(["pack", "config", "--json", "a/b", "--enable"]).args).toEqual(["pack", "config", "a/b", "--enable"]);
  expect(normalizeArguments(["pack", "config", "a/b", "--json=true"]).deprecated).toBe(false);
});

test("request input preserves full ingress data and rejects malformed maps", () => {
  const body = {
    text: "hello",
    source: "cli",
    channel: "channel",
    repo: "/repo",
    actor: "person",
    pipeline: "p",
    mode: "autonomous" as const,
    key: "stable",
    labels: { l: "v" },
    headers: { h: "v" },
    query: { q: "v" },
    facts: { f: [1, 2] },
    body: ["payload"],
  };
  expect(requestInput(body)).toEqual(body);
  expect(requestInput({ text: "hello" }).source).toBe("cli");
  expect(() => requestInput({ text: "hello", labels: { l: 1 } })).toThrow("strings");
  expect(() => requestInput({ text: "hello", mode: "wrong" })).toThrow("mode");
  expect(() => requestInput({ text: "hello", unknown: true })).toThrow("Unknown");
  expect(() => requestInput({ text: "" })).toThrow("nonempty");
});
