import { expect, test } from "bun:test";
import { builtinModules } from "./index.js";

test("builtins export define* contributions without an Integration wrapper", () => {
  const modules = builtinModules(() => {
    throw new Error("unused");
  });
  expect(modules.map((m) => m.def.id)).toEqual(["intake", "repo", "code", "github", "telegram"]);
  expect(modules.find((m) => m.def.id === "code")?.def.actions?.map((a) => a.id)).toEqual(["code.plan", "code.verify"]);
  expect(modules.find((m) => m.def.id === "github")?.def.actions?.map((a) => a.id)).toEqual(["github.open-pr", "github.merge"]);
  expect(modules.find((m) => m.def.id === "intake")?.def.actions?.map((a) => a.id)).toEqual(["intake.route"]);
  expect(modules.every((m) => !("defaultPipeline" in m.def))).toBe(true);
});

test("only builtins with background work carry a service, kept out of the SDK module contract", () => {
  const modules = builtinModules(() => {
    throw new Error("unused");
  });
  expect(modules.filter((m) => m.service !== undefined).map((m) => m.def.id)).toEqual(["intake", "github", "telegram"]);
  expect(modules.every((m) => !("setup" in m.def))).toBe(true);
});
