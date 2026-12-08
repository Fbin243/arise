import { expect, test } from "bun:test";
import { ANIMALS, PALETTES, avatarOf, hashOf, mixColor, randomAvatar, storedAvatar, subpaths } from "./agent-avatar";

test("an agent id always yields the same avatar", () => {
  expect(avatarOf("reviewer")).toEqual(avatarOf("reviewer"));
  expect(hashOf("a")).not.toBe(hashOf("b"));
});

test("the catalogue holds one hundred distinct animals", () => {
  expect(ANIMALS).toHaveLength(100);
  expect(new Set(ANIMALS.map((animal) => animal.name)).size).toBe(100);
});

test("a spread of ids covers every animal and palette", () => {
  const specs = Array.from({ length: 5000 }, (_, index) => avatarOf(`agent-${index}`));
  expect(new Set(specs.map((spec) => spec.animal.name)).size).toBe(ANIMALS.length);
  expect(new Set(specs.map((spec) => spec.palette.name)).size).toBe(PALETTES.length);
});

test("every animal draws a body and optional eye holes from absolute subpaths", () => {
  for (const animal of ANIMALS) {
    expect(animal.body.startsWith("M")).toBe(true);
    expect(animal.holes === "" || animal.holes.startsWith("M")).toBe(true);
    for (const layer of [animal.body, animal.tone, animal.shade, animal.holes, ...animal.lines.map((line) => line.d)]) {
      expect(layer === "" || layer.startsWith("M")).toBe(true);
      expect(layer.includes("m")).toBe(false);
    }
  }
});

test("subpaths split a path at every move command", () => {
  expect(subpaths("M0 0L1 1ZM2 2L3 3Z")).toEqual(["M0 0L1 1Z", "M2 2L3 3Z"]);
  expect(subpaths("")).toEqual([]);
});

test("mixColor blends two hex colors", () => {
  expect(mixColor("#000000", "#ffffff", 0.5)).toBe("#808080");
  expect(mixColor("#a78bfa", "#a78bfa", 0.3)).toBe("#a78bfa");
});

test("a stored avatar wins over the id hash and missing parts fall back to it", () => {
  const hashed = avatarOf("builder");
  const stored = avatarOf("builder", { animal: "owl", color: "ember" });
  expect(stored.animal.name).toBe("owl");
  expect(stored.palette.name).toBe("ember");
  const partial = avatarOf("builder", { animal: "owl", color: "" });
  expect(partial.palette.name).toBe(hashed.palette.name);
  expect(avatarOf("builder", { animal: "unknown", color: "nope" })).toEqual(hashed);
});

test("stored avatars are read from registry values", () => {
  expect(storedAvatar({ animal: "owl", color: "ember" })).toEqual({ animal: "owl", color: "ember" });
  expect(storedAvatar({ animal: "owl" })).toEqual({ animal: "owl", color: "" });
  expect(storedAvatar({})).toBeNull();
  expect(storedAvatar("owl")).toBeNull();
});

test("random avatars name a known animal and color", () => {
  const first = randomAvatar(() => 0);
  expect(first).toEqual({ animal: ANIMALS[0]?.name ?? "", color: PALETTES[0]?.name ?? "" });
  const last = randomAvatar(() => 0.999);
  expect(last).toEqual({ animal: ANIMALS.at(-1)?.name ?? "", color: PALETTES.at(-1)?.name ?? "" });
  const names = new Set(ANIMALS.map((animal) => animal.name));
  expect(names.has(randomAvatar().animal)).toBe(true);
});
