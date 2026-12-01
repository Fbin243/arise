import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseInputObject, readInput } from "./input.js";

const root = await mkdtemp(join(tmpdir(), "arise-nested-json-"));
afterAll(async () => rm(root, { recursive: true, force: true }));

async function input(raw: string) {
  const path = join(root, `${crypto.randomUUID()}.json`);
  await writeFile(path, raw);
  return readInput(path);
}

test.each(['{"facts":{"nested":[1e400]}}', '{"body":{"nested":{"value":-1e400}}}', '{"ttlMin":1e400}'])(
  "JSON input rejects numeric overflow instead of silently serializing null: %s",
  async (raw) => {
    await expect(input(raw)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  },
);

test.each(["x", "雪"])("file and inline input enforce UTF-8 byte bounds: %s", async (character) => {
  const raw = JSON.stringify({ raw: character.repeat(262_145) });
  await expect(input(raw)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(() => parseInputObject(raw)).toThrow("Input exceeds 262144 bytes");
});

test("JSON input accepts the exact byte boundary without truncating", async () => {
  const raw = JSON.stringify({ raw: "x".repeat(262_134) });
  expect(Buffer.byteLength(raw)).toBe(262_144);
  expect(await input(raw)).toEqual({ raw: "x".repeat(262_134) });
});

test("file input refuses malformed UTF-8 rather than replacing bytes", async () => {
  const path = join(root, "malformed.json");
  await writeFile(path, Buffer.from([123, 34, 120, 34, 58, 34, 255, 34, 125]));
  await expect(readInput(path)).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

test("JSON input retains finite extremes and nested falsy values without evaluating field names", async () => {
  const parsed = await input('{"facts":{"values":[1e308,-1e308,5e-324,0,false,"",null]},"__proto__":{"literal":true}}');
  expect(parsed["facts"]).toEqual({ values: [1e308, -1e308, 5e-324, 0, false, "", null] });
  expect(Object.hasOwn(parsed, "__proto__")).toBe(true);
  expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  expect(JSON.stringify(parsed)).toContain('"__proto__":{"literal":true}');
});

test.each(["[]", "null", "true", '{"password":"private-fixture",bad}', '"private-fixture"'])(
  "invalid JSON objects report only sanitized input errors: %s",
  async (raw) => {
    const failure: unknown = await input(raw).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "INVALID_INPUT" });
    expect(String(failure)).not.toContain("private-fixture");
  },
);
