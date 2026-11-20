import { expect, test } from "bun:test";
import { failureMessage, fallbackValue, ignoreFailure } from "./ignore-failure.js";

test("reports rejected promises and ignores fulfilled ones", async () => {
  const seen: string[] = [];
  const report = (message: string): void => {
    seen.push(message);
  };
  await ignoreFailure(Promise.resolve("ok"), report);
  await ignoreFailure(Promise.reject(new Error("boom")), report);
  await ignoreFailure(Promise.reject("raw"), report);
  expect(seen).toEqual(["boom", "raw"]);
  expect(failureMessage(new Error("x"))).toBe("x");
  expect(await fallbackValue(Promise.resolve(1), 0, report)).toBe(1);
  expect(await fallbackValue(Promise.reject(new Error("nope")), 0, report)).toBe(0);
  expect(seen.at(-1)).toBe("nope");
});
