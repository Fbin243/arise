import { expect, test } from "bun:test";
import { ASSETS_DIR, builtinModules } from "./index.js";

test("builtins export define* contributions without an Integration wrapper", () => {
  const modules = builtinModules(() => {
    throw new Error("unused");
  });
  expect(modules.map((m) => m.def.id)).toEqual(["router", "repo", "code", "doctor", "github", "telegram"]);
  expect(modules.find((m) => m.def.id === "code")?.def.actions?.map((a) => a.id)).toEqual(["code.plan", "code.verify"]);
  expect(modules.find((m) => m.def.id === "github")?.def.actions?.map((a) => a.id)).toEqual(["github.open-pr", "github.merge"]);
  expect(modules.find((m) => m.def.id === "router")?.def.actions?.map((a) => a.id)).toEqual(["router.route"]);
  expect(modules.every((m) => !("defaultPipeline" in m.def))).toBe(true);
});

test("only builtins with background work carry a service, kept out of the SDK module contract", () => {
  const modules = builtinModules(() => {
    throw new Error("unused");
  });
  expect(modules.filter((m) => m.service !== undefined).map((m) => m.def.id)).toEqual(["github", "telegram"]);
  expect(modules.every((m) => !("setup" in m.def))).toBe(true);
});

test("asset directories follow the assets root passed in", () => {
  const unused = () => {
    throw new Error("unused");
  };
  const moved = builtinModules(unused, "/opt/arise/builtins");
  expect(moved.filter((m) => m.assets !== "").map((m) => m.assets)).toEqual([
    "/opt/arise/builtins/router",
    "/opt/arise/builtins/code",
    "/opt/arise/builtins/github",
  ]);
  expect(builtinModules(unused).find((m) => m.def.id === "code")?.assets).toBe(`${ASSETS_DIR}/code`);
});
