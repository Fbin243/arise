import { expect, test } from "bun:test";
import { envNames, lowerEnv, lowerScript } from "./script.js";

test("env names never hold literal secrets and scripts lower to a timeout", () => {
  expect(envNames().parse(["TOKEN"])).toEqual(["TOKEN"]);
  expect(envNames().safeParse({ TOKEN: "secret" }).success).toBe(false);
  expect(lowerEnv(["TOKEN"])["TOKEN"]).toBe("$" + "{TOKEN}");
  expect(lowerScript("run.py", { args: [], timeout: "2m" }).timeoutSec).toBe(120);
});
