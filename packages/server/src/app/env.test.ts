import { expect, test } from "bun:test";
import { createEnv, parseEnv } from "./env.js";

test("env layers values, drops undefined and removes on null", () => {
  const env = createEnv({ A: "1", B: undefined });
  expect(env.get("A")).toBe("1");
  expect(env.get("B")).toBeUndefined();
  env.set("B", "2");
  env.set("A", null);
  expect(env.get("A")).toBeUndefined();
  expect(env.inherited()).toEqual({ B: "2" });
});

test("parseEnv reads plain, quoted and commented lines", () => {
  expect(parseEnv("A=1\n# c\nB=\"two\"\nC='three'\nbad\n=x")).toEqual({ A: "1", B: "two", C: "three" });
});
